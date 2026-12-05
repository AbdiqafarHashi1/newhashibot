"""Replay the supplied Crypto Prop strategy/risk idea without changing HashiBot setup."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from statistics import mean, pstdev
import hashlib
import json
from pathlib import Path

from commercial_d import load, month
from crypto_development import ROOT
from crypto_personal_screen import Account

OUT = ROOT / 'docs/research/crypto-prop-idea-20261205'
D, H, Q = 86_400_000, 3_600_000, 900_000
CAPITAL = 25000
A, B = 'ASIA_SWEEP_RSI', 'H4_BB_KC_BREAKOUT'
IDS = {'A': (A,), 'B': (B,), 'AB': (A, B)}


def ema(values, period):
    out = []
    for v in values:
        out.append(v if not out else out[-1]+2*(v-out[-1])/(period+1))
    return out


def wilder(values, period):
    out = [None]*len(values)
    if len(values)>=period:
        out[period-1] = mean(values[:period])
        for i in range(period,len(values)):
            out[i] = out[i-1]+(values[i]-out[i-1])/period
    return out


def atr(rows, period):
    tr = [b['h']-b['l'] if i==0 else max(b['h']-b['l'], abs(b['h']-rows[i-1]['c']), abs(b['l']-rows[i-1]['c']))
          for i,b in enumerate(rows)]
    return wilder(tr,period)


def rsi(rows):
    diff = [b['c']-a['c'] for a,b in zip(rows,rows[1:])]
    gains = wilder([max(0,d) for d in diff],14)
    losses = wilder([max(0,-d) for d in diff],14)
    return [None]+[None if g is None else 50 if g==l==0 else 100 if l==0 else 100-100/(1+g/l)
                   for g,l in zip(gains,losses)]


def offer(symbol, idea, at, side, price, stop, target):
    if min(price,stop,target)<=0 or side*(price-stop)<=0 or side*(target-price)<=0:
        return None
    timer = (at//D*D+21*H-at) if idea==A else 365*D
    return dict(symbol=symbol,strategy_id=idea,at=at,side=side,reference=price,stop=stop,
                tp1=target,target=target,partial_fraction=0 if idea==A else .5,
                maximum_hold_ms=timer)


def risk_budget_pct(equity, phase):
    if equity<CAPITAL:
        return .5
    return 1.5 if equity>=1.02*CAPITAL and phase!='FUNDED' else 1.


def asia(symbol, rows):
    strength, volatility = rsi(rows),atr(rows,14)
    asian = defaultdict(list)
    for i,b in enumerate(rows):
        opened = b['t']; at=opened+Q
        day, minute = divmod(opened,D)
        if minute<7*H:
            asian[day].append(b)
            continue
        if at>day*D+15*H or strength[i] is None or volatility[i] is None:
            continue
        ref=asian[day]
        if [r['t'] for r in ref]!=list(range(day*D,day*D+7*H,Q)):
            continue
        high,low=max(r['h'] for r in ref),min(r['l'] for r in ref)
        if (high-low)/low>.025:
            continue
        buy=b['l']<low<b['c'] and strength[i]<35
        sell=b['h']>high>b['c'] and strength[i]>65
        if buy==sell:
            continue
        side=1 if buy else -1
        stop=(b['l'] if buy else b['h'])-side*.2*volatility[i]
        target=b['c']+3*(b['c']-stop)
        signal=offer(symbol,A,at,side,b['c'],stop,target)
        if signal:
            yield signal


def compression(symbol, rows):
    close=[b['c'] for b in rows]
    middle,slow,kc,trail=ema(close,20),ema(close,200),atr(rows,20),atr(rows,14)
    # Preserve consecutive full H4 observations for squeeze and EMA seed.
    if any(b['t']-a['t']!=4*H for a,b in zip(rows,rows[1:])):
        raise ValueError(f'Missing H4 observation: {symbol}')
    streak=0
    trail_at={}
    offers=[]
    for i,b in enumerate(rows):
        at=b['t']+4*H
        if trail[i] is not None:
            trail_at[at]=(b['h'],b['l'],trail[i])
        if i<19 or kc[i] is None:
            continue
        values=close[i-19:i+1]
        center,sigma=mean(values),pstdev(values)
        upper,lower=center+2*sigma,center-2*sigma
        if streak>=6 and i>=199 and b['v']>1.8*mean(x['v'] for x in rows[i-19:i+1]):
            buy=b['c']>max(upper,slow[i]);sell=b['c']<min(lower,slow[i])
            if buy!=sell:
                side=1 if buy else -1
                s=offer(symbol,B,at,side,b['c'],middle[i],b['c']+2*(b['c']-middle[i]))
                if s:
                    offers.append(s)
        streak=streak+1 if upper<middle[i]+1.5*kc[i] and lower>middle[i]-1.5*kc[i] else 0
    return offers,trail_at


@dataclass
class Cycle:
    key: str
    reference: float
    target_at: int | None = None
    booked_pct: float | None = None


class IdeaAccount(Account):
    daily_loss_pct = 2.0
    cooldown_after_losses = 2
    min_challenge_days = 5

    def __init__(self,lineup,phase,stress,data,trailing,strategy_ids=None):
        # Baseline Account's peak limit is replaced by the explicit static loss threshold.
        super().__init__(lineup,strategy_ids if strategy_ids is not None else IDS[lineup],CAPITAL,1,5,stress,data['specs'],data['start'],data['end'],
                         limits=dict(daily_loss_pct=self.daily_loss_pct,peak_loss_pct=99,correlated_open_risk_pct=2,
                                     entry_margin_pct=30,max_positions=2))
        self.phase=phase
        self.losses=0
        self.paused_until=0
        self.entry_days=set()
        self.fired_a=set()
        self.trailing=trailing
        self.cycle=Cycle(month(data['start']),CAPITAL)
        self.cycles=[]
        self.static_locked=False
        self.max_daily=0.
        self.max_static=0.
        self.hard_daily=0
        self.hard_static=0
        self.target_before_days=0
        self.challenge_at=None

    def exit(self,*args,**kwargs):
        n=len(self.decisions)
        super().exit(*args,**kwargs)
        if len(self.decisions)>n:
            closed=self.decisions[-1]
            self.losses=self.losses+1 if closed['net']<0 else 0
            if self.cooldown_after_losses and self.losses>=self.cooldown_after_losses:
                self.paused_until=max(self.paused_until,closed['closed']+D)
                self.losses=0
                self.events['TWO_LOSS_COOLDOWN']+=1

    def process_bar(self,symbol,bar,at):
        p=self.positions.get(symbol)
        if not p:
            return
        trail_multiple=self.runner_multiple(p['strategy_id'])
        if trail_multiple is None:
            return super().process_bar(symbol,bar,at)
        tp1=p['target']
        p['target']=float('inf') if p['side']==1 else 0.
        super().process_bar(symbol,bar,at)
        if symbol not in self.positions:
            return
        p['target']=tp1
        info=self.trailing.get(symbol,{}).get(at)
        if p['partial_taken'] and 'partial_at' not in p:
            p['partial_at']=at
        if p['partial_taken'] and info and p['partial_at']<=at-4*H:
            high,low,value=info
            stop=high-trail_multiple*value if p['side']==1 else low+trail_multiple*value
            p['stop']=max(p['stop'],stop) if p['side']==1 else min(p['stop'],stop)

    def runner_multiple(self, strategy):
        return 2.5 if strategy==B else None

    def trade_risk_dollars(self, equity):
        return CAPITAL*risk_budget_pct(equity,self.phase)/100

    def signal_risk_dollars(self, signal, equity):
        return self.trade_risk_dollars(equity)

    def funded_target_reference(self):
        return self.cycle.reference

    def month_open_reference(self, equity):
        return equity

    def prepare_entry(self, signal, opening, at):
        return signal

    def after_entry(self, signal, at, marks):
        pass

    def account_floor_locked(self, at, marks, adverse_equity):
        return False

    def research_details(self):
        return {}

    def entry_allowed(self, signal, at):
        return True

    def handle_target(self, at, opening, marks):
        target=(self.funded_target_reference() if self.phase=='FUNDED' else CAPITAL)*(1+(.082 if self.phase=='PHASE_1' else .052))
        if self.cycle.target_at is None and set(self.positions)<=set(opening) and self.equity_after_close(marks)>=target:
            if self.phase=='FUNDED' or len(self.entry_days)>=self.min_challenge_days:
                self.flatten(marks,at,'FUNDED_MONTH_LOCK' if self.phase=='FUNDED' else 'CHALLENGE_TARGET')
                if self.balance+1e-7>=target:
                    self.cycle.target_at=at
                    self.cycle.booked_pct=100*(self.balance/self.cycle.reference-1)
                    if self.phase!='FUNDED':
                        self.challenge_at=at
            else:
                self.target_before_days+=1

    def equity_after_close(self,marks):
        value=self.balance
        for symbol,p in self.positions.items():
            px=marks[symbol]*(1-p['side']*p['slip'])
            value+=p['qty']*(p['side']*(px-p['entry'])-p['fee_rate']*px)
        return value

    def flatten(self,marks,at,reason):
        for symbol in list(self.positions):
            self.exit(symbol,marks[symbol],at,reason)
        self.mark(marks)

    def observe(self,at,bars,opening,signals,funding,marks,prior_marks):
        if self.static_locked or self.challenge_at is not None:
            return
        # Bound floating equity with adverse OHLC extrema; the ledger still applies its stop-first exits.
        adverse={symbol:max(bar['l'],p['stop']) if p['side']==1 else min(bar['h'],p['stop'])
                 for symbol,bar in bars.items() if (p:=self.positions.get(symbol)) and p['opened']<=bar['t']}
        adverse_eq=self.equity({**prior_marks,**adverse})
        daily_basis=self.day_equity
        daily_loss=100*(daily_basis-adverse_eq)/daily_basis
        total_loss=100*(CAPITAL-adverse_eq)/CAPITAL
        self.max_daily=max(self.max_daily,daily_loss)
        self.max_static=max(self.max_static,total_loss)
        self.hard_daily+=daily_loss>=5
        self.hard_static+=total_loss>=10
        previous_day=self.day
        super().step(at,bars,opening,[],funding,marks)
        eq=self.equity(marks)
        self.max_daily=max(self.max_daily,100*(self.day_equity-eq)/self.day_equity)
        self.max_static=max(self.max_static,100*(CAPITAL-eq)/CAPITAL)
        if total_loss>=6 or eq<=CAPITAL*.94:
            self.static_locked=True
            self.flatten(marks,at,'STATIC_CAPITAL_LOCK')
            return
        if (daily_loss>=self.daily_loss_pct and previous_day==at//D) or self.daily_lock:
            self.daily_lock=True
            self.flatten(marks,at,'INTERNAL_DAILY_LOCK')
        if self.phase=='FUNDED' and month(at)!=self.cycle.key:
            self.cycles.append(self.cycle.__dict__|{'endMarkedEquity':self.equity(marks)})
            self.cycle=Cycle(month(at),self.month_open_reference(self.equity(marks)))
        if self.account_floor_locked(at,marks,adverse_eq):
            return
        self.handle_target(at,opening,marks)
        if self.cycle.target_at is not None or self.daily_lock or at<self.paused_until:
            return
        for s in signals:
            if self.static_locked or self.daily_lock or at<self.paused_until:
                break
            if s['strategy_id'] not in self.ids or not self.entry_allowed(s,at):
                continue
            key=(s['symbol'],at//D)
            if s['strategy_id']==A and key in self.fired_a:
                continue
            eq=self.equity(marks)
            daily_floor=self.day_equity*(1-self.daily_loss_pct/100)
            dollars=min(self.signal_risk_dollars(s,eq),eq-daily_floor,eq-CAPITAL*.94)
            if dollars<=0:
                self.blocked['INSUFFICIENT_LOSS_BUFFER']+=1
                continue
            self.risk=dollars/eq*100
            before=self.sequence
            prepared=self.prepare_entry(s,opening,at)
            if prepared is None:
                continue
            super().step(at,{},opening,[prepared],{},marks)
            if self.sequence>before:
                self.entry_days.add(at//D)
                if s['strategy_id']==A:
                    self.fired_a.add(key)
                self.after_entry(s,at,marks)


def run(data, generate=None, lineups=IDS, account_type=IdeaAccount, stress_modes=(False,True),
        *, symbols=('BTCUSDT','ETHUSDT','SOLUSDT'), directional=False, payoff=False,
        phases=('PHASE_1','PHASE_2','FUNDED')):
    start,end=data['start'],data['end']
    events=defaultdict(list)
    opens,closes,funding=defaultdict(dict),defaultdict(dict),defaultdict(lambda:defaultdict(list))
    trailing={}
    funnel=Counter()
    for symbol in symbols:
        m15=data['frames'][symbol]['15m']
        if generate is None:
            reversal=list(asia(symbol,m15)) if symbol!='SOLUSDT' else []
            breakout,trailing[symbol]=compression(symbol,data['frames'][symbol]['4h'])
            candidates=[*reversal,*breakout]
        else:
            candidates,trailing[symbol],observed=generate(symbol,data)
            funnel.update(observed)
        for s in candidates:
            events[s['at']].append(s)
        for bar in m15:
            if start<=bar['t']<end:
                opens[bar['t']][symbol]=bar
                closes[bar['t']+Q][symbol]=bar
        for f in data['funding'][symbol]:
            funding[int(f['fundingTime'])][symbol].append(f)
    accounts={(l,p,t):account_type(l,p,t,data,trailing,lineups[l]) for l in lineups
              for p in phases for t in stress_modes}
    marks={}
    for at in sorted(set(opens)|set(closes)|set(funding)):
        if not start<=at<=end:
            continue
        prior=dict(marks)
        marks.update({s:b['c'] for s,b in closes[at].items()})
        marks.update({s:b['o'] for s,b in opens[at].items()})
        all_signals=sorted(events[at],key=lambda s:(s['strategy_id'],s['symbol'])) if at<end else []
        for a in accounts.values():
            a.observe(at,closes[at],opens[at],all_signals,funding[at],marks,prior)
    result={}
    for (lineup,phase,stress),a in accounts.items():
        open_at_cutoff=len(a.positions)
        booked_pct=100*(a.balance/CAPITAL-1)
        marks_pct=100*(a.equity(marks)/CAPITAL-1)
        month_cycles=[*a.cycles,a.cycle.__dict__|{'endMarkedEquity':a.equity(marks)}] if phase=='FUNDED' else []
        natural=[d for d in a.decisions]
        report=a.finish(marks)
        result[f'{lineup}:{phase}:{"stress" if stress else "base"}']={
            'entries':a.sequence,'entry_days':len(a.entry_days),'closed_before_cutoff':len(natural),'open_at_cutoff':open_at_cutoff,
            'closed_win_rate':100*sum(d['net']>0 for d in natural)/len(natural) if natural else None,
            'profit_factor_including_terminal_exit':report['profit_factor'],
            'booked_pct_before_terminal_exit':booked_pct,'marked_pct_before_terminal_exit':marks_pct,
            'net_pct_if_closed_at_terminal_quote':report['return_pct'],
            'max_daily_drawdown_pct':max(a.max_daily,0.),'max_static_drawdown_pct':max(a.max_static,0.),
            'peak_equity_drawdown_pct':report['close_sampled_drawdown_pct'],
            'days_to_phase_goal':(a.challenge_at-start)/D if a.challenge_at is not None else None,
            'target_observations_with_too_few_active_days':a.target_before_days,
            'hard_daily_breach_observations':a.hard_daily,'hard_static_breach_observations':a.hard_static,
            'funded_months':month_cycles,'funded_locked_months':sum(x['target_at'] is not None for x in month_cycles),
            'events':dict(a.events),'blocked':dict(a.blocked),
        }
        if payoff:
            marks_r=[d['net']/(abs(d['entry']-d['initial_stop'])*d['quantity']) for d in a.decisions]
            winners=[value for value in marks_r if value>0]
            losers=[value for value in marks_r if value<0]
            case=result[f'{lineup}:{phase}:{"stress" if stress else "base"}']
            case.update(win_rate_pct=report['win_rate_pct'],
                        average_win_r=mean(winners) if winners else None,
                        average_loss_r=mean(losers) if losers else None,
                        terminal_closes=report['open_before_terminal_close'],
                        static_loss_locked=a.static_locked,
                        phase_target_at=a.challenge_at)
            case.update(a.research_details())
        if directional:
            sides={f['position_id']:f['side'] for f in a.fills}
            breakdown={}
            for label,side in (('long',1),('short',-1)):
                closed=[d for d in natural if sides[d['position_id']]==side]
                wins=sum(d['net']>0 for d in closed)
                breakdown[label]=dict(entries=sum(sides[d['position_id']]==side for d in a.decisions),
                                      closed=len(closed),wins=wins,
                                      win_rate=100*wins/len(closed) if closed else None)
            case=result[f'{lineup}:{phase}:{"stress" if stress else "base"}']
            case['directional']=breakdown
            case['entries_by_symbol']=dict(Counter(d['symbol'] for d in a.decisions))
    return {'raw_signals':Counter(s['strategy_id'] for at,items in events.items() if start<=at<end for s in items),
            **({'candidate_funnel':funnel} if generate is not None else {}),'cases':result}


def main():
    results={}
    for scope in ('HISTORY','NOVEMBER'):
        data,_,digest=load(scope)
        results[scope]={'start':data['start'],'end_exclusive':data['end'],'input_sha256':digest,**run(data)}
    (OUT/'receipt.json').write_text(json.dumps({
        'schema':'crypto-prop-idea/v1','runner_sha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        'protocol_sha256':hashlib.sha256((OUT/'PROTOCOL.md').read_bytes()).hexdigest(),'scopes':results,
    },indent=2,allow_nan=False)+'\n')


if __name__=='__main__':
    main()
