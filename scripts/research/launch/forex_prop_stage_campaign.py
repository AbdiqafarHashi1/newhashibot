"""Replay the stage-based Prop account policies on native M5 bid/ask histories."""
from bisect import bisect_left
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
import gzip
import json
from math import ceil, floor
from statistics import median
from zoneinfo import ZoneInfo

from forex_prop_redesign_campaign import CAPITAL, DEV, END, month_starts, payment_date
from forex_prop_stage_entries import ROOT, UTC, WEIGHTS, build_entries, load_legacy, load_quotes, utc_day

OUT = ROOT / 'docs/research/forex-prop-stage-impulse-20261207'
PRAGUE = ZoneInfo('Europe/Prague')
SLIPPAGE = .000075
COMMISSION = 5.25
CARRY = .00015
DAY_CAP = CAPITAL*.011
STAGE_RULES = {'PHASE_1': (.0125, 2.2, 1.5), 'PHASE_2': (.01, 2.0, 1.3),
                       'FUNDED': (.005, 1.8, None), 'INSTANT': (.0045, 1.5, None)}
CONTRACTS = {'XAUUSD':100, 'GBPJPY':100_000, 'USDJPY':100_000, 'EURUSD':100_000, 'GBPUSD':100_000}
TICKS = {'XAUUSD':.01, 'GBPJPY':.001, 'USDJPY':.001, 'EURUSD':.00001, 'GBPUSD':.00001}


def timestamp(day):
    return int(datetime.combine(day, time(), UTC).timestamp()//60)


def month(day):
    return day.isoformat()[:7]


def iso(at):
    return datetime.fromtimestamp(at*60, UTC).isoformat() if at is not None else None


def lot_floor(lots):
    return floor(max(0., lots)*100+1e-8)/100


def executable(price, side, symbol):
    tick = TICKS[symbol]
    return side*floor(side*price*(1-side*SLIPPAGE)/tick+1e-8)*tick


@dataclass
class Position:
    order: object
    entry: float
    stop: float
    target: float | None
    break_even: float | None
    lots: float
    conversion: float
    at: int
    initial_risk: float
    margin: float
    carry: float = 0.
    entry_distance: float = 0.
    favorable: float | None = None


class Tape:
    def __init__(self, quotes):
        clock = sorted(set().union(*(set(q) for q in quotes.values())))
        self.clock = clock
        self.book = {}
        last_fx = None
        for at in clock:
            observed = {s:q[at] for s,q in quotes.items() if at in q}
            fx_bar = observed.get('USDJPY')
            if fx_bar or last_fx:
                open_fx = 1/fx_bar.bid[0] if fx_bar else last_fx
                close_fx = 1/fx_bar.bid[3] if fx_bar else last_fx
                instant = datetime.fromtimestamp(at*60, PRAGUE)
                self.book[at] = (observed, open_fx, close_fx, instant.date())
                last_fx = close_fx
        self.clock = sorted(self.book)

    def between(self, start, end):
        left, right = (bisect_left(self.clock, timestamp(day)) for day in (start,end))
        return self.clock[left:right]


class Account:
    profit_cap = DAY_CAP
    instant_target = .05
    trailing_reserve = .03

    def __init__(self, start, end, stage, first_target, tape, offers, gates, full_account_risk=False):
        self.start, self.end, self.stage, self.initial = start, end, stage, stage
        self.first_target = first_target
        self.tape, self.offers, self.gates = tape, offers, gates
        self.full_account_risk = full_account_risk
        self.minimum_days = 5 if first_target==.08 else 4
        self.wait = 21 if first_target==.08 else 14
        self.only_instant = stage == 'INSTANT'
        self.balance = self.peak = self.report_peak = CAPITAL
        self.daily_start = CAPITAL
        self.at = timestamp(start)
        self.ready_at = self.at
        self.first_reward_trade = self.previous_claim = None
        self.phase_start = self.at
        self.first_pass = self.full_pass = None
        self.entries, self.trades, self.payouts, self.stages = [], [], [], []
        self.entry_days = set()
        self.positions, self.pending, self.last_mark = {}, {}, {}
        self.cycles, self.utc_net = defaultdict(float), defaultdict(float)
        self.summaries = {month(d):dict(trading_net=0., gross_debits=0., cash_requested=0., cash_received=0.,
                                        entries=0, locked_on=None, ending_balance=None, ending_equity=None)
                          for d in month_starts(start.replace(day=1), end)}
        self.month_locked = self.settled_day = None
        self.lock_pending = False
        self.current_day = self.firm_day = None
        self.failure = None
        self.drawdown = 0.
        self.counters = Counter()

    @property
    def summary(self):
        return self.summaries[month(self.current_day)]

    def net(self, p, price, conversion):
        factor = conversion if p.order.symbol.endswith('JPY') else p.conversion
        return (p.order.side*(price-p.entry)*CONTRACTS[p.order.symbol]*factor-2*COMMISSION)*p.lots

    def target_net(self, p, conversion):
        return self.net(p, p.target, conversion) if p.target is not None else 0.

    def mark(self, observed, index, conversion):
        equity = self.balance
        for symbol,p in self.positions.items():
            bar = observed.get(symbol)
            if bar:
                values = bar.bid if p.order.side>0 else bar.ask
                price = executable(values[index], p.order.side, symbol)
            else:
                price = self.last_mark[symbol]
            equity += self.net(p, price, conversion)
        return equity

    def observe_equity(self, equity):
        self.report_peak = max(self.report_peak, equity)
        self.drawdown = max(self.drawdown, (self.report_peak-equity)/self.report_peak)
        floor_value = self.peak-CAPITAL*.10 if self.only_instant else CAPITAL*.90
        if equity < floor_value-1e-7:
            self.failure = 'TRAILING_LOSS' if self.only_instant else 'STATIC_LOSS'
        elif equity < self.daily_start-CAPITAL*(.03 if self.only_instant else .05)-1e-7:
            self.failure = 'DAILY_EQUITY_LOSS'

    def book(self, value):
        self.balance += value
        self.peak = max(self.peak, self.balance)
        self.utc_net[self.current_day] += value
        self.summary['trading_net'] += value
        if self.stage=='FUNDED' and self.initial=='PHASE_1':
            self.summary['funded_trading_net'] += value
        self.cycles[self.firm_day] += value

    def exit(self, symbol, price, conversion, reason):
        p = self.positions.pop(symbol)
        result = self.net(p, price, conversion)
        self.book(result)
        self.trades.append(dict(symbol=symbol, stage=self.stage, source=p.order.source,
                                side=p.order.side, opened=p.at, closed=self.at, entry=p.entry,
                                exit=price, lots=p.lots, net=result-p.carry, reason=reason))
        if self.only_instant and self.utc_net[self.current_day] > self.profit_cap+1e-7:
            self.counters['daily_cap_slippage_overrun'] += 1

    def flatten(self, quotes, conversion, index, reason):
        for symbol, p in list(self.positions.items()):
            bar = quotes.get(symbol)
            if bar:
                price = (bar.bid if p.order.side>0 else bar.ask)[index]
                self.exit(symbol, executable(price,p.order.side,symbol), conversion, reason)
            else:
                self.counters['flatten_awaited_native_quote'] += 1
        return not self.positions

    def trade_rules(self, order):
        return STAGE_RULES[self.stage]

    def fill_stop(self, order, entry, tick):
        return order.side*floor(order.side*order.stop/tick+1e-8)*tick

    def sizing_limits(self, symbol, equity, risk, margin_per_lot):
        risk_limit = max(0., equity)*risk
        if not self.full_account_risk:
            risk_limit *= WEIGHTS[symbol]
        daily_room = equity-self.daily_start+CAPITAL*(.03 if self.only_instant else .04)
        symbol_margin = .30*equity*WEIGHTS[symbol]/margin_per_lot if self.full_account_risk else float('inf')
        return risk_limit, daily_room, symbol_margin

    def size_lots(self, maximum):
        return lot_floor(maximum)

    def try_order(self, order, bar, conversion, equity, index=0):
        symbol, side = order.symbol, order.side
        if len(self.positions)>=2 or symbol in self.positions:
            return False
        entry_quotes = bar.ask if side>0 else bar.bid
        tick = TICKS[symbol]
        limit = side*floor(side*order.limit/tick+1e-8)*tick if order.limit is not None else None
        if limit is None:
            entry = executable(entry_quotes[0], -side, symbol)
        elif side*(entry_quotes[index]-limit) <= 0:
            entry = entry_quotes[0] if index==0 else limit
        else:
            return False
        stop = self.fill_stop(order,entry,tick)
        distance = side*(entry-stop)
        if distance < tick-1e-8:
            self.counters['invalid_stop_at_fill'] += 1
            return True
        risk, target_r, be_r = self.trade_rules(order)
        qty_factor = CONTRACTS[symbol]*(conversion if symbol.endswith('JPY') else 1.)
        risk_per_lot = side*(entry-executable(stop,side,symbol))*qty_factor+2*COMMISSION
        target = (side*ceil(side*(entry+side*distance*target_r)/tick-1e-8)*tick
                  if target_r is not None else None)
        margin_per_lot = (entry*qty_factor if symbol!='USDJPY' else CONTRACTS[symbol])/30
        risk_limit, daily_room, symbol_margin = self.sizing_limits(symbol,equity,risk,margin_per_lot)
        candidates = [risk_limit/risk_per_lot, symbol_margin,
                      (.30*equity-sum(p.margin for p in self.positions.values()))/margin_per_lot,
                      (daily_room-sum(p.initial_risk for p in self.positions.values()))/risk_per_lot]
        if self.only_instant and target is not None:
            unit_profit = max(1e-6,side*(target-entry)*qty_factor-2*COMMISSION)
            headroom = self.profit_cap-self.utc_net[self.current_day]-sum(
                max(0.,self.target_net(p,conversion)) for p in self.positions.values())
            candidates.append(headroom/unit_profit)
        lots = self.size_lots(min(candidates))
        if lots < .01:
            self.counters['lot_or_daily_budget_rejection'] += 1
            return True
        position = Position(order,entry,stop,target,
                            entry+side*distance*be_r if be_r else None,lots,1.,self.at,
                            lots*risk_per_lot,lots*margin_per_lot,entry_distance=distance)
        self.positions[symbol] = position
        self.entry_days.add(self.firm_day)
        self.summary['entries'] += 1
        self.entries.append(dict(at=self.at,symbol=symbol,source=order.source,stage=self.stage,lot=lots,
                                 fraction_at_stop=lots*risk_per_lot/equity,target_r=target_r,
                                 break_even_r=be_r))
        if self.first_reward_trade is None and self.stage in ('FUNDED','INSTANT'):
            self.first_reward_trade = self.at
        if order.limit is not None:
            self.counters['filled_impulse'] += 1
        return True

    def stop_reason(self, position):
        return 'BREAK_EVEN' if position.stop==position.entry else 'STOP'

    def process_position(self, symbol, bar, conversion, entered_intrabar=False):
        p = self.positions[symbol]
        side = p.order.side
        quotes = bar.bid if side>0 else bar.ask
        low, high = (quotes[2], quotes[1]) if side>0 else (quotes[1],quotes[2])
        if side*(low-p.stop) <= 0:
            price = p.stop if entered_intrabar or side*(quotes[0]-p.stop)>0 else quotes[0]
            self.exit(symbol,executable(price,side,symbol),conversion,self.stop_reason(p))
        elif not entered_intrabar and p.target is not None and side*(high-p.target) >= 0:
            self.exit(symbol,p.target,conversion,'TARGET')
        elif not entered_intrabar:
            self.adjust_stop(p,high)

    def adjust_stop(self, position, favorable):
        if position.break_even is not None and position.order.side*(favorable-position.break_even)>=0:
            position.stop, position.break_even = position.entry, None
            self.counters['stop_moved_to_entry'] += 1

    def adverse_mark(self, quotes, conversion):
        equity = self.balance
        for symbol, p in self.positions.items():
            bar = quotes.get(symbol)
            side = p.order.side
            if bar is None:
                price = self.last_mark[symbol]
            else:
                bid_ask = bar.bid if side>0 else bar.ask
                worst = bid_ask[2] if side>0 else bid_ask[1]
                # Stop trigger limits adverse exposure except for an opening gap through the stop.
                price = side*max(side*worst,min(side*p.stop,side*bid_ask[0]))
                price = executable(price,side,symbol)
            equity += self.net(p,price,conversion)
        return equity

    def advance(self, quotes, conversion):
        target = self.first_target if self.stage=='PHASE_1' else .05
        if len(self.entry_days)<self.minimum_days or self.mark(quotes,3,conversion)<CAPITAL*(1+target):
            return
        if not self.flatten(quotes,conversion,3,'PHASE_TARGET') or self.balance+1e-7<CAPITAL*(1+target):
            return
        self.stages.append(dict(stage=self.stage,start=self.phase_start,at=self.at+5,
                                balance=self.balance,days=len(self.entry_days)))
        if self.stage=='PHASE_1':
            self.stage,self.first_pass = 'PHASE_2',self.at+5
        else:
            self.stage,self.full_pass = 'FUNDED',self.at+5
        self.ready_at=self.phase_start=self.at+5+1440
        self.balance=self.peak=self.report_peak=self.daily_start=CAPITAL
        self.entry_days.clear()
        self.pending.clear()
        self.cycles.clear()
        self.utc_net.clear()
        for summary in self.summaries.values():
            summary['funded_trading_net']=0.

    def should_lock(self, monthly_profit):
        return monthly_profit >= CAPITAL*(self.instant_target if self.only_instant else .0505)-1e-7

    def pinned_cycle(self, key):
        return self.lock_pending or self.month_locked == key

    def reward_debited(self, gross):
        pass

    def lock_and_request(self, quotes, conversion, index):
        instant = self.only_instant
        key = month(self.current_day)
        pnl = self.summary['funded_trading_net'] if self.initial=='PHASE_1' and not instant else self.summary['trading_net']
        observed_at = self.at+(5 if index==3 else 0)
        if not self.pinned_cycle(key) and self.should_lock(pnl):
            self.month_locked = key
            self.lock_pending = True
            self.summary['locked_on'] = iso(observed_at)
            self.pending.clear()
        pinned = self.pinned_cycle(key)
        awaiting_payment = self.settled_day is not None and self.current_day<self.settled_day
        if pinned:
            self.flatten(quotes,conversion,index,'MONTH_LOCK')
        if not pinned or self.positions or self.first_reward_trade is None or self.current_day.weekday()>4:
            return pinned or awaiting_payment
        initial_wait = (14 if instant else self.wait)*1440
        boundary = (self.previous_claim if self.previous_claim is not None else self.first_reward_trade)+initial_wait
        profit = self.balance-CAPITAL
        if observed_at < boundary or profit < (CAPITAL*self.instant_target if instant else 20)-1e-7:
            return True
        if instant and max(self.cycles.values(),default=0) > .30*profit+1e-7:
            self.counters['best_day_blocked_bars'] += 1
            return True
        if instant and self.balance-profit < self.peak-CAPITAL*.10+CAPITAL*self.trailing_reserve-1e-7:
            self.counters['trailing_cushion_blocked_bars'] += 1
            return True
        if instant and self.balance-profit < self.daily_start-CAPITAL*.03-1e-7:
            self.counters['payout_daily_floor_blocked_bars'] += 1
            return True
        paid = payment_date(self.current_day)
        cash = profit*(.90 if instant else .80)
        self.summary['gross_debits'] += profit
        self.summary['cash_requested'] += cash
        if paid<self.end:
            self.summaries[month(paid)]['cash_received'] += cash
        self.payouts.append(dict(request=iso(observed_at),estimated_cash=paid.isoformat(),
                                 observed_window=paid<self.end,gross=profit,cash=cash,
                                 best_day_ratio=max(self.cycles.values(),default=0)/profit,
                                 remaining_trailing_headroom=CAPITAL-(self.peak-CAPITAL*.10) if instant else None))
        self.previous_claim, self.settled_day = observed_at, paid
        self.lock_pending = False
        self.balance -= profit
        self.reward_debited(profit)
        self.cycles.clear()
        return True

    def opening_policy(self, quotes, conversion):
        pass

    def daily_policy(self, quotes, conversion, index, equity):
        return False

    def pause_for_profit(self):
        return self.only_instant and self.utc_net[self.current_day]>=self.profit_cap-1e-7

    def step(self, at):
        self.at = at
        quotes, open_fx, close_fx, firm_day = self.tape.book[at]
        self.current_day = utc_day(at)
        if self.firm_day != firm_day:
            self.firm_day, self.daily_start = firm_day, self.balance
        if at < self.ready_at:
            return
        self.opening_policy(quotes,open_fx)
        if self.only_instant and at%1440>=1245:
            self.pending.clear()
            self.flatten(quotes,open_fx,0,'UTC_FLAT')
        for symbol,p in list(self.positions.items()):
            bar = quotes.get(symbol)
            if not bar:
                continue
            side = p.order.side
            price = (bar.bid if side>0 else bar.ask)[0]
            self.last_mark[symbol] = executable(price,side,symbol)
            if side*(price-p.stop)<=0:
                reason = self.stop_reason(p)
                self.exit(symbol,self.last_mark[symbol],open_fx,reason)
            elif p.target is not None and side*(price-p.target)>=0:
                self.exit(symbol,p.target,open_fx,'TARGET')

        equity = self.mark(quotes,0,open_fx)
        self.observe_equity(equity)
        if self.failure:
            return
        risk_locked = self.daily_policy(quotes,open_fx,0,equity)
        locked = self.stage in ('FUNDED','INSTANT') and self.lock_and_request(quotes,open_fx,0)
        daily_locked = self.pause_for_profit()
        if daily_locked:
            self.pending.clear()
            self.flatten(quotes,open_fx,0,'UTC_PROFIT_CAP')

        intrabar_fills = set()
        if not risk_locked and not locked and not daily_locked and (not self.only_instant or at%1440<1185):
            intrabar_fills = self.enter_orders(at,quotes,open_fx,equity)
        adverse_equity = self.adverse_mark(quotes,open_fx)
        self.observe_equity(adverse_equity)
        if self.failure:
            return
        for symbol in tuple(self.positions):
            if symbol in quotes:
                self.process_position(symbol,quotes[symbol],open_fx,symbol in intrabar_fills)
        if not self.only_instant and at%1440==1320:
            for p in self.positions.values():
                debit = p.margin*30*CARRY
                p.carry += debit
                self.book(-debit)
        self.daily_policy(quotes,close_fx,3,min(adverse_equity,self.mark(quotes,3,close_fx)))
        if self.pause_for_profit():
            self.pending.clear()
            self.flatten(quotes,close_fx,3,'UTC_PROFIT_CAP')
        if self.stage in ('FUNDED','INSTANT'):
            self.lock_and_request(quotes,close_fx,3)
        self.final_mark(quotes,close_fx)
        if not self.failure and self.stage in ('PHASE_1','PHASE_2'):
            self.advance(quotes,close_fx)

    def enter_orders(self, at, quotes, conversion, equity):
        for s,o in list(self.pending.items()):
            if at>=o.expires:
                self.pending.pop(s)
                self.counters['expired_impulse'] += 1
        for order in self.offers.get(at,()):
            symbol=order.symbol
            if symbol in self.positions or symbol in self.pending:
                continue
            if order.limit is not None:
                self.pending[symbol]=order
                self.counters['placed_impulse'] += 1
            elif symbol in quotes:
                self.try_order(order,quotes[symbol],conversion,equity)

        eligible = [s for s in self.pending if s in quotes and at in self.gates[s]]
        intrabar_fills = set()
        for observed_open in (True,False):
            for symbol in eligible:
                order = self.pending.get(symbol)
                if order is None:
                    continue
                index = 0 if observed_open else 2 if order.side>0 else 1
                opened = self.try_order(order,quotes[symbol],conversion,equity,index)
                if opened:
                    self.pending.pop(symbol)
                    if not observed_open and symbol in self.positions:
                        intrabar_fills.add(symbol)
        return intrabar_fills

    def final_mark(self, quotes, conversion):
        equity = self.mark(quotes,3,conversion)
        self.observe_equity(equity)
        for symbol,p in self.positions.items():
            if symbol in quotes:
                price = (quotes[symbol].bid if p.order.side>0 else quotes[symbol].ask)[3]
                self.last_mark[symbol] = executable(price,p.order.side,symbol)
        self.summary.update(ending_balance=self.balance,ending_equity=equity)

    def run(self):
        for at in self.tape.between(self.start,self.end):
            self.step(at)
            if self.failure:
                break
        return dict(start=str(self.start),end=str(self.end),initial=self.initial,stage=self.stage,
                    first_target=self.first_target,first_pass=iso(self.first_pass),full_pass=iso(self.full_pass),
                    failure=self.failure,failed_at=iso(self.at) if self.failure else None,
                    through=iso(self.at+5),balance=self.balance,open_positions=len(self.positions),
                    drawdown=self.drawdown, stages=self.stages, entries=self.entries,trades=self.trades,
                    payouts=self.payouts,months=self.summaries,counters=dict(self.counters))


def cohorts():
    for day in month_starts(DEV,END):
        for offset in (0,7,14) if day.month<10 else (0,7):
            yield day+timedelta(days=offset)


def statistics(results):
    output = {}
    for target in (.08,.10):
        paths = [r for r in results if r['initial']=='PHASE_1' and r['first_target']==target]
        output[str(target)] = {'starts':len(paths),'phase1_passes':sum(bool(r['first_pass']) for r in paths),
                               'full_passes':sum(bool(r['full_pass']) for r in paths)}
        for stage in ('first_pass','full_pass'):
            durations = [(datetime.fromisoformat(r[stage])-datetime.fromisoformat(r['start']).replace(tzinfo=UTC))
                         .total_seconds()/86400 for r in paths if r[stage]]
            output[str(target)]['median_'+stage+'_days'] = median(durations) if durations else None
    return output


def main():
    quotes, manifests = load_quotes()
    tape = Tape(quotes)
    impulse, gates, screening = build_entries(quotes,tape.clock)
    legacy, scanner_sources = load_legacy(gates)
    hybrid = {at:impulse.get(at,[])+legacy.get(at,[]) for at in impulse.keys()|legacy.keys()}
    receipt = dict(schema='forex-prop-stage-impulse/v1', sources=manifests, scanner_sources=scanner_sources,
                   impulse_screening=screening,
                   impulse_signals_by_month=dict(Counter(month(utc_day(at)) for at, orders in impulse.items() for _ in orders)),
                   legacy_entries=sum(map(len,legacy.values())), lineups={})
    print('Prepared archive and signals',screening,receipt['legacy_entries'],flush=True)
    months = month_starts(DEV,END)
    variants = (('IMPULSE',impulse,False),('IMPULSE_AND_LEGACY',hybrid,False),
                ('FULL_ACCOUNT_RISK',hybrid,True))
    for name, offers, full_account_risk in variants:
        def replay(start,end,mode,target=.10):
            return Account(start,end,mode,target,tape,offers,gates,full_account_risk).run()
        results = [replay(start,END,'PHASE_1',target) for target in (.08,.10) for start in cohorts()]
        for start,end in zip(months,months[1:]+[END]):
            results.extend(replay(start,end,mode) for mode in ('FUNDED','INSTANT'))
        results.append(replay(DEV,END,'INSTANT'))
        receipt['lineups'][name] = dict(statistics=statistics(results),results=results)
        print(name,receipt['lineups'][name]['statistics'],flush=True)
    payload = json.dumps(receipt,separators=(',',':'),allow_nan=False).encode()
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(payload,mtime=0))


if __name__ == '__main__':
    main()
