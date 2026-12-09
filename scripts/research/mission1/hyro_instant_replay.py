"""One-position Hyro Instant research replay, with realized ledger and fixed limits."""
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from math import isclose
from statistics import mean

from hyro_instant_data import DAY, FIRST, STEP

CAPITAL = 25_000.
FEE = .0006
SLIP = .0005
SPLIT = .8
PAYOUT = .02*CAPITAL
MAX_DEBIT = .05*CAPITAL
QUALIFY_NOTIONAL = .05*CAPITAL
QUALIFY_MOVE = .01
MAX_NOTIONAL = 2*CAPITAL
MAX_MARGIN = .25*CAPITAL
INACTIVITY_BARS = 30*DAY//STEP
DAILY_PROFIT = .012*CAPITAL
DAILY_GUARD = .016*CAPITAL
DAILY_FIRM = .03*CAPITAL
STATIC_FIRM = .95*CAPITAL
TRADE_WARNING = .02*CAPITAL
MIN_CASH = .005
BARS_PER_DAY = DAY//STEP


@dataclass(frozen=True)
class Policy:
    engines: tuple[str, ...]
    risk: float
    vwap: bool = False
    mean_first: bool = False
    cooldown_days: int = 0
    qualify_each_cycle: bool = False
    qualifying_min_net: float | None = None
    adverse_first: bool = True
    fee: float = FEE
    slip: float = SLIP
    leverage: float = 10.
    max_cost_r: float | None = None
    enforce_firm: bool = True


@dataclass
class Position:
    symbol: str
    engine: str
    side: int
    entry: float
    stop: float
    first_target: float | None
    second_target: float
    first_fraction: float
    quantity: float
    entry_bar: int
    planned_risk: float
    notional: float
    net: float
    fees: float
    funding: float = 0.
    gross_price_pnl: float = 0.
    partial: bool = False


def crossing(start, end, level, higher):
    sign = 1 if higher else -1
    if sign*(start-level)>=0:
        return 0.
    if sign*(end-level)>=0:
        return (level-start)/(end-start)
    return None


def series_drawdown_stats(trades):
    wins, losses = [], []
    streak = max_streak = four_loss_episodes = 0
    for trade in trades:
        net = trade['net']
        if net < -MIN_CASH:
            losses.append(net)
            streak += 1
            max_streak = max(max_streak,streak)
            four_loss_episodes += int(streak==4)
        else:
            streak = 0
            if net > MIN_CASH:
                wins.append(net)
    count = len(trades)
    return dict(trades=count,wins=len(wins),losses=len(losses),breakeven=count-len(wins)-len(losses),
                win_rate=len(wins)/count if count else None,
                profit_factor=sum(wins)/-sum(losses) if losses else None,
                average_win=mean(wins) if wins else None,average_loss=mean(losses) if losses else None,
                max_losing_streak=max_streak,four_loss_episodes=four_loss_episodes,
                net_trading_pnl=sum(t['net'] for t in trades),fees=sum(t['fees'] for t in trades),
                funding=sum(t['funding'] for t in trades))


class Account:
    def __init__(self,data,signals,policy):
        self.data,self.signals,self.policy = data,signals,policy
        self.balance = self.cycle_book = self.day_open = self.day_begin_balance = CAPITAL
        self.peak = self.min_equity = CAPITAL
        self.drawdown = self.debits = self.reset_forfeit = 0.
        self.day = None
        self.day_traded = False
        self.locked = False
        self.completed_days = 0
        self.qualifying_days = 0
        self.lifetime_qualifying_days = 0
        self.last_qualified_day = None
        self.day_has_qualifying_trade = False
        self.last_trade_bar = None
        self.position = None
        self.failure = self.failure_bar = None
        self.warnings = 0
        self.loss_streak = 0
        self.cooldown_through = -1
        self.counters = Counter()
        self.trades, self.payouts = [], []

    def mark(self, price):
        p = self.position
        return self.balance + (p.quantity*p.side*(price-p.entry) if p else 0.)

    def liquidation(self, raw):
        if self.position is None:
            return self.balance
        p = self.position
        execution = raw*(1-p.side*self.policy.slip)
        return self.balance+p.quantity*(p.side*(execution-p.entry)-self.policy.fee*execution)

    def limits(self, equity, bar):
        provider_daily = self.day_open-DAILY_FIRM
        self.min_equity = min(self.min_equity,equity)
        adjusted = equity+self.debits+self.reset_forfeit
        self.peak = max(self.peak,adjusted)
        self.drawdown = max(self.drawdown,(self.peak-adjusted)/self.peak)
        if not self.policy.enforce_firm or self.failure:
            return
        if equity < STATIC_FIRM-MIN_CASH:
            self.fail('STATIC_5',bar)
        elif equity < provider_daily-MIN_CASH:
            self.fail('DAILY_3',bar)

    def fail(self, reason, bar):
        if self.failure is None:
            self.failure,self.failure_bar = reason,bar

    def begin_day(self, day):
        if self.day_traded:
            self.completed_days += 1
            threshold = self.policy.qualifying_min_net
            if self.day_has_qualifying_trade and threshold is not None:
                if self.balance-self.day_begin_balance >= threshold-MIN_CASH:
                    self.record_qualifying_day()
        self.day = day
        self.day_open = self.day_begin_balance = self.balance
        self.day_traded = self.day_has_qualifying_trade = self.locked = False

    def record_qualifying_day(self):
        if self.last_qualified_day!=self.day:
            self.qualifying_days += 1
            self.lifetime_qualifying_days += 1
            self.last_qualified_day = self.day

    def enter(self, signal, raw, bar):
        p = self.policy
        side = signal.side
        distance = signal.stop_distance
        entry = raw*(1+side*p.slip)
        stop = entry-side*distance
        if stop <= 0:
            return False
        if p.max_cost_r is not None and 2*(p.fee+p.slip)*raw/distance > p.max_cost_r:
            self.counters['friction_rejected'] += 1
            return False
        if signal.engine=='I1':
            first, second, fraction = entry+side*.85*distance, entry+side*1.50*distance, .75
        else:
            first, second, fraction = entry+.80*distance, signal.second_target, .80
            if second<=entry:
                self.counters['i2_mean_behind_fill'] += 1
                return False
            if second<=first:
                if not p.mean_first:
                    self.counters['i2_mean_before_tp1'] += 1
                    return False
                first = None
                self.counters['i2_full_at_early_mean'] += 1
        planned_exit = stop*(1-side*p.slip)
        loss_per_unit = side*(entry-planned_exit)+p.fee*(entry+planned_exit)
        notional_limit = min(MAX_NOTIONAL,MAX_MARGIN*p.leverage,self.balance*p.leverage)
        quantity = min(self.balance*p.risk/loss_per_unit,notional_limit/entry)
        notional = entry*quantity
        paid = p.fee*notional
        self.balance -= paid
        self.position = Position(signal.symbol,signal.engine,side,entry,stop,first,second,fraction,
                                 quantity,bar,loss_per_unit*quantity,notional,-paid,paid)
        self.day_traded = True
        self.last_trade_bar = bar
        return True

    def close(self, raw, bar, cause, fraction=1.):
        p = self.position
        size = p.quantity*fraction
        execution = raw*(1-p.side*self.policy.slip)
        fee = execution*size*self.policy.fee
        price_pnl = p.side*(execution-p.entry)*size
        delta = price_pnl-fee
        self.balance += delta
        p.net += delta
        p.fees += fee
        p.gross_price_pnl += price_pnl
        if fraction<1:
            p.quantity -= size
            p.stop = p.entry
            p.first_target = None
            p.partial = True
            self.counters['tp1_partials'] += 1
            return
        qualifies = p.notional>=QUALIFY_NOTIONAL and abs(p.gross_price_pnl)>=QUALIFY_MOVE*p.notional
        if qualifies:
            self.day_has_qualifying_trade = True
            if self.policy.qualifying_min_net is None:
                self.record_qualifying_day()
        self.trades.append(dict(engine=p.engine,symbol=p.symbol,side=p.side,entry_bar=p.entry_bar,
                                exit_bar=bar,reason=cause,net=p.net,fees=p.fees,funding=p.funding,
                                entry_notional=p.notional,gross_price_pnl=p.gross_price_pnl,
                                qualifying_trade=bool(qualifies),tp1=p.partial,planned_risk=p.planned_risk,
                                net_r=p.net/p.planned_risk))
        self.position = None
        if p.net < -TRADE_WARNING-MIN_CASH:
            self.warnings += 1
            if self.warnings>=2 and self.policy.enforce_firm:
                self.fail('SECOND_TRADE_2',bar)
        if p.net < -MIN_CASH:
            self.loss_streak += 1
            if self.loss_streak>=3 and self.policy.cooldown_days:
                self.cooldown_through = self.day+self.policy.cooldown_days
                self.counters['streak_cooldown_starts'] += 1
        else:
            self.loss_streak = 0

    def eligible(self):
        return self.qualifying_days>=3 or (self.payouts and not self.policy.qualify_each_cycle)

    def harvest(self, bar):
        net = self.balance-self.cycle_book
        if self.position or self.failure or not self.eligible() or net < PAYOUT-MIN_CASH:
            return
        gross = min(net,MAX_DEBIT)
        forfeit = net-gross
        self.payouts.append(dict(bar=bar,gross=gross,cash=SPLIT*gross,reset_forfeit=forfeit,
                                 qualifying_days=self.qualifying_days))
        self.balance -= net
        self.debits += gross
        self.reset_forfeit += forfeit
        self.day_open -= net
        self.day_begin_balance -= net
        self.cycle_book = self.balance
        if self.policy.qualify_each_cycle:
            self.qualifying_days = 0

    def candidate_events(self, quote_from, quote_to, mark_from, mark_to):
        p = self.position
        e0,e1 = self.mark(mark_from),self.mark(mark_to)
        n0,n1 = self.liquidation(quote_from),self.liquidation(quote_to)
        items = []
        if self.policy.enforce_firm:
            items.extend([
                ('STATIC_5',e0,e1,STATIC_FIRM-MIN_CASH,False),
                ('DAILY_3',e0,e1,self.day_open-DAILY_FIRM-MIN_CASH,False),
            ])
        items.extend([
            ('DAILY_GUARD',e0,e1,self.day_open-DAILY_GUARD,False),
            ('STOP',quote_from,quote_to,p.stop,p.side<0),
            ('DAILY_LOCK',n0,n1,self.day_open+DAILY_PROFIT,True),
        ])
        if self.eligible():
            items.append(('HARVEST',n0,n1,self.cycle_book+PAYOUT,True))
        target = p.first_target if p.first_target is not None else p.second_target
        items.append(('TP1' if p.first_target is not None else 'TP2',quote_from,quote_to,target,p.side>0))
        for order,(kind,start,end,level,higher) in enumerate(items):
            touch = crossing(start,end,level,higher)
            if touch is not None:
                yield touch,order,kind

    def segment(self, quote_from, quote_to, mark_from, mark_to, bar):
        while self.position is not None and not self.failure:
            match = min(self.candidate_events(quote_from,quote_to,mark_from,mark_to),default=None)
            if match is None:
                self.limits(self.mark(mark_to),bar)
                return
            touch,_,kind = match
            raw = quote_from+touch*(quote_to-quote_from)
            mark_price = mark_from+touch*(mark_to-mark_from)
            self.limits(self.mark(mark_price),bar)
            if kind in ('STATIC_5','DAILY_3'):
                self.fail(kind,bar)
            if kind in ('DAILY_GUARD','DAILY_LOCK'):
                self.locked = True
                self.counters[kind.lower()] += 1
            if kind=='TP1' and not self.failure:
                # Price improvement on a gap through a profit order is omitted.
                self.close(self.position.first_target,bar,kind,self.position.first_fraction)
            else:
                if kind=='TP2' and not self.failure:
                    raw = self.position.second_target
                self.close(raw,bar,self.failure or kind)
                self.limits(self.balance,bar)
                if self.balance >= self.day_open+DAILY_PROFIT-MIN_CASH and not self.locked:
                    self.locked = True
                    self.counters['daily_lock'] += 1
                self.harvest(bar)
            quote_from,mark_from = raw,mark_price

    def scan_position(self, bar):
        p = self.position
        prices, marks, funding = self.data[p.symbol]
        trade, mark = prices[bar], marks[bar]
        raw, opening_mark = trade[0],mark[0]
        rate = funding.get(bar)
        if rate and bar!=p.entry_bar:
            payment = -p.side*p.quantity*opening_mark*rate
            self.balance += payment
            p.net += payment
            p.funding += payment
        self.segment(raw,raw,opening_mark,opening_mark,bar)
        if self.position is None or self.failure:
            return
        if bar%BARS_PER_DAY>=23*4:
            self.close(raw,bar,'UTC_23')
            self.limits(self.balance,bar)
            self.harvest(bar)
            return
        adverse,favorable = (2,1) if p.side>0 else (1,2)
        path = (adverse,favorable,3) if self.policy.adverse_first else (favorable,adverse,3)
        previous = 0
        for field in path:
            self.segment(trade[previous],trade[field],mark[previous],mark[field],bar)
            if not self.position or self.failure:
                return
            previous = field

    def run(self,start,end):
        if start>=end or start%DAY or end%DAY:
            raise ValueError('Replay must cover whole UTC days')
        start_bar,end_bar = (start-FIRST)//STEP,(end-FIRST)//STEP
        self.last_trade_bar = start_bar
        for bar in range(start_bar,end_bar):
            if self.policy.enforce_firm and not self.position:
                if bar-self.last_trade_bar>=INACTIVITY_BARS:
                    self.fail('INACTIVE_30',bar)
                    break
            day = bar//BARS_PER_DAY
            if day!=self.day:
                if self.position:
                    raise RuntimeError('Held a position across a UTC day boundary')
                self.begin_day(day)
                self.harvest(bar)
            if self.position:
                self.scan_position(bar)
                if self.failure:
                    break
                continue
            if self.locked or bar%BARS_PER_DAY>=23*4:
                continue
            for signal in self.signals.get(bar,()):
                if signal.engine not in self.policy.engines:
                    continue
                if signal.engine=='I1' and self.policy.vwap and not signal.vwap_aligned:
                    self.counters['vwap_rejected'] += 1
                    continue
                if day<=self.cooldown_through:
                    self.counters['streak_cooldown_skipped'] += 1
                    continue
                if not self.enter(signal,self.data[signal.symbol][0][bar,0],bar):
                    continue
                self.scan_position(bar)
                break
            if self.failure:
                break
        if self.position:
            raise RuntimeError('A terminal account must reconcile a closed position ledger')
        net = sum(t['net'] for t in self.trades)
        if not isclose(CAPITAL+net-self.debits-self.reset_forfeit,self.balance,abs_tol=1e-6):
            raise RuntimeError('Trade ledger, payout debits and ending balance do not reconcile')
        return self.receipt(start,end)

    def receipt(self,start,end):
        cash = sum(p['cash'] for p in self.payouts)
        days = (end-start)/DAY
        first,last = (datetime.fromtimestamp(t,timezone.utc) for t in (start,end))
        months = ((last.year-first.year)*12+last.month-first.month
                  if first.day==last.day==1 else days*12/365.25)
        observed = (FIRST+self.failure_bar*STEP-start)/DAY if self.failure_bar is not None else days
        stats = series_drawdown_stats(self.trades)
        attribution = defaultdict(list)
        for trade in self.trades:
            attribution[trade['engine']].append(trade)
        return dict(start=start,end=end,policy=asdict(self.policy),survival_days=observed,
                    failure=self.failure,min_equity=self.min_equity,max_drawdown=self.drawdown,
                    ending_balance=self.balance,warnings=self.warnings,cash=cash,
                    cash_per_14d=cash*14/days,cash_per_month=cash/months,
                    first_cash_day=(FIRST+self.payouts[0]['bar']*STEP-start)/DAY if self.payouts else None,
                    payout_count=len(self.payouts),payouts=self.payouts,completed_utc_trading_days=self.completed_days,
                    qualifying_utc_days=self.lifetime_qualifying_days,reset_forfeit=self.reset_forfeit,
                    stats=stats,attribution={engine:series_drawdown_stats(trades) for engine,trades in attribution.items()},
                    counters=dict(self.counters),trades=self.trades)
