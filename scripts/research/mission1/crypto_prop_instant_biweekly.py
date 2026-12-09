"""Cell 47 Instant and increased-risk Funded comparison on the frozen Binance tape."""
from argparse import ArgumentParser
from collections import Counter, defaultdict, deque
from concurrent.futures import ProcessPoolExecutor
from copy import deepcopy
from dataclasses import asdict, dataclass, replace
import gzip
from hashlib import sha256
import json
from pathlib import Path
from statistics import mean

import crypto_prop_2step_data as archive
from crypto_prop_2step_campaign import CAPITAL, DAY, END, SLIP, START, TAKER, Tape, iso
from crypto_prop_2step_signals import FVG
from crypto_prop_ceiling_sweep import BASELINE, OUT as CEILING, CeilingCampaign
from crypto_prop_profiles import PHASES
from crypto_prop_ten_coin import PULLBACK, ROOT, SYMBOL_UNIVERSE, engine_counts, macro_filter, raw_lineup

HOUR = archive.HOUR
EPS = 1e-7
PUBLIC_START = archive.epoch('2024-01-01')
MONTHS = tuple(f'{y}-{m:02}' for y,n in ((2023,3),(2024,12),(2025,12),(2026,11))
               for m in (range(10,13) if y==2023 else range(1,n+1)))
OUT = ROOT/'crypto-prop-instant-test-20261209'
CONTEXT = None


@dataclass(frozen=True)
class Policy:
    account: str
    base_risk: float
    cadence: str
    target: float
    daily_loss: float
    trail: bool = False
    max_loss: float = .10
    early_lock: float = 0.
    profit_cap: float = 0.
    qualifying_days: int = 0
    warning_trade: float = 0.
    equity_anchor: bool = False
    leverage: int = 10
    headroom: bool = True


CONTROL = Policy('protected',.0055,'protected',.02,.05)
MATCHED = {
    'CFT-INSTANT-SPEC': Policy('instant',.0065,'14d',.02,.04,True,.06,.035,leverage=5),
    'HYRO-INSTANT-SPEC': Policy('instant',.0065,'14d',.02,.03,True,.06,.035,.008,equity_anchor=True),
    'HYRO-INSTANT-PUBLIC': Policy('instant',.0065,'demand',31.25/CAPITAL,.03,max_loss=.05,
                                  qualifying_days=3,warning_trade=.02,equity_anchor=True),
}


def trailing_floor(initial, peak, loss=.06):
    if peak >= initial*(1+loss)-EPS:
        return initial
    return max(initial*(1-loss),peak*(1-loss))


def payment_amount(booked, executable_net, balance_after_flat, floor, target, retain=0.):
    net = min(booked,executable_net)
    if net < target-EPS:
        return 0.
    gross = min(net*(1-retain),balance_after_flat-floor)
    return max(0.,gross)


def review_schedule(at, due):
    return due + (1+(at-due)//(14*DAY))*14*DAY


class CycleCampaign(CeilingCampaign):
    """Funded-only runner. The existing Cell 47 engine owns orders and exits."""
    def __init__(self,*args,profile,policy):
        super().__init__(*args,profile=profile)
        self.policy = policy
        self.cycle_start = self.start
        self.cycle_book = self.balance
        self.next_review = self.start+14*DAY
        self.booked = deque()
        self.trade_days = set()
        self.initial_trade_days = set()
        self.trailing_peak = CAPITAL
        self.profit_locks = []
        self.review_receipts = []
        self.wait_locked = False
        self.daily_cap_day = None
        self.warning_outcomes = []
        self.trade_net = defaultdict(float)
        self.entry_geometry = None
        self.firm_failure = False

    def book(self,amount,kind):
        super().book(amount,kind)
        if self.policy.account!='instant':
            if self.booked and self.booked[-1][0]==self.at:
                tick,old = self.booked.pop()
                amount += old
            self.booked.append((self.at,amount))

    def enter(self,signal,quotes,marks):
        p=self.policy
        if p.account!='protected' and (self.wait_locked or self.paused or self.daily_cap_day==self.at//DAY):
            return
        raw,filled,stop = self.entry_prices(signal,quotes)
        distance=signal.side*(filled-stop)
        if p.account!='instant' and signal.engine in (FVG,PULLBACK) and distance>0:
            if 2*(TAKER+SLIP)*raw/distance>.12:
                self.counters['funded_friction_filter']+=1
                return
        before=len(self.entries)
        self.entry_geometry=(signal,quotes,marks)
        try:
            super().enter(signal,quotes,marks)
        finally:
            self.entry_geometry=None
        if len(self.entries)>before:
            self.trade_days.add(self.at//DAY)
            self.initial_trade_days.add(self.at//DAY)

    def risk_fraction(self,equity):
        p=self.policy
        if p.account=='protected':
            risk=super().risk_fraction(equity)
        elif p.account=='active':
            risk=.006 if equity<CAPITAL*.955-EPS else p.base_risk
        elif p.account=='matched':
            risk=.0025 if self.reduced else p.base_risk
        else:
            risk=p.base_risk
        if self.entry_geometry is None or equity<=0:
            return risk
        signal,quotes,marks=self.entry_geometry
        if p.account!='instant' and p.headroom:
            room=equity-self.payout_floor()
            if room<CAPITAL*.0125:
                liability = 0.
                for s, position in self.positions.items():
                    side = position.signal.side
                    filled = position.stop*(1-side*(SLIP+.0005))
                    liability += position.quantity*max(0.,side*(marks[s]['o']-filled)+TAKER*filled)
                risk=min(risk,max(0.,room*.25-liability)/equity)
        if p.leverage<10:
            _,filled,stop=self.entry_prices(signal,quotes)
            stop_fill=stop*(1-signal.side*SLIP)
            unit_risk=signal.side*(filled-stop_fill)+TAKER*(filled+stop_fill)
            gross=sum(marks[s]['o']*position.quantity for s,position in self.positions.items())
            margin=max(0.,p.leverage*equity-gross)
            risk=min(risk,margin/filled*unit_risk/equity)
        return risk

    def observe(self,value,at,peak=True):
        p = self.policy
        if p.account!='instant':
            super().observe(value,at,peak)
            self.firm_failure=self.failure in ('STATIC_LOSS','DAILY_LOSS')
            return
        self.last_equity=value
        self.min_equity=min(self.min_equity,value)
        if peak:
            self.peak=max(self.peak,value)
            self.trailing_peak=max(self.trailing_peak,value)
        self.drawdown=max(self.drawdown,(self.peak-value)/self.peak)
        floor=self.payout_floor()
        daily=self.day_open-CAPITAL*p.daily_loss if p.equity_anchor else self.day_open*(1-p.daily_loss)
        if value<floor-EPS:
            self.failure='TRAILING_LOSS' if p.trail else 'STATIC_LOSS'
        elif value<daily-EPS:
            self.failure='DAILY_LOSS'
        if self.failure:
            self.firm_failure=True
            self.failure_at,self.failure_equity=at,value

    def exit(self,symbol,reference,when,reason,*,fraction=1.):
        super().exit(symbol,reference,when,reason,fraction=fraction)
        if not self.policy.warning_trade:
            return
        self.trade_net[symbol]+=self.trades[-1]['net']
        if symbol not in self.positions:
            net=self.trade_net.pop(symbol)
            if net < -CAPITAL*self.policy.warning_trade-EPS:
                self.warning_outcomes.append(dict(at=when,symbol=symbol,net=net))
                if len(self.warning_outcomes)>1:
                    self.failure,self.failure_at,self.failure_equity='TRADE_LOSS_LIMIT',when,self.balance
                    self.firm_failure=True

    def payout_floor(self):
        if self.policy.account!='instant':
            return super().payout_floor()
        if self.policy.trail:
            return trailing_floor(CAPITAL,self.trailing_peak,self.policy.max_loss)
        return CAPITAL*(1-self.policy.max_loss)

    def pull_booked(self,at):
        if self.policy.account=='instant':
            return self.balance-self.cycle_book
        cutoff=at-30*DAY
        while self.booked and self.booked[0][0]<cutoff:
            self.booked.popleft()
        return sum(net for _,net in self.booked)

    def pay(self,quotes,field,at,booked,net,approval):
        p=self.policy
        floor=self.payout_floor()+(0. if p.account=='instant' else CAPITAL*.015)
        target=p.target*CAPITAL
        retain=0. if p.account=='instant' else .10
        flat=self.liquidation_value(quotes,field)
        gross=payment_amount(booked,net,flat,floor,target,retain)
        required = target if p.account=='instant' else CAPITAL*.0075
        if gross<required-EPS:
            return False
        self.flatten(quotes,field,at,'REWARD_FLATTEN')
        self.observe(self.balance,at)
        if self.failure or self.balance-gross<floor-EPS:
            return False
        self.payouts.append(dict(at=at,month=self.month,trigger=approval,gross=gross,
                                 cash80=.8*gross,cash90=.9*gross,post_balance=self.balance-gross,
                                 pre_debit_floor=floor,cycle_start=self.cycle_start))
        self.balance-=gross
        self.monthly['gross_debit']+=gross
        self.monthly['target_locks']+=1
        self.peak=max(self.balance,self.peak-gross)
        if p.account!='instant':
            self.day_open-=gross/.95
        elif p.equity_anchor:
            self.day_open-=gross
        else:
            self.day_open-=gross/(1-p.daily_loss)
        self.cycle_book=self.balance
        self.cycle_start=at
        self.trade_days.clear()
        self.booked.clear()
        self.wait_locked=False
        self.locked=p.cadence=='protected'
        return True

    def payout(self,quotes,field,at,month_end=False):
        p=self.policy
        prior=self.locked
        self.locked=True
        try:
            super().payout(quotes,field,at,month_end)
        finally:
            self.locked=prior
        if self.failure or self.locked or (self.paused and p.account=='protected'):
            return
        if p.profit_cap and self.daily_cap_day!=self.day and (
            self.equity({s:self.tape.mark[s][self.at] for s in self.positions},field)
            >= self.day_open+CAPITAL*p.profit_cap-EPS
        ):
            self.flatten(quotes,field,at,'DAILY_PROFIT_CAP')
            self.observe(self.balance,at)
            if self.failure:
                return
            self.daily_cap_day=self.day
            self.counters['daily_profit_cap']+=1
        booked=self.pull_booked(at)
        net=booked+self.liquidation_value(quotes,field)-self.balance
        if p.cadence in ('protected','cft'):
            if at-self.cycle_start<30*DAY and len(self.trade_days)<15:
                return
            self.pay(quotes,field,at,booked,net,'CFT_STANDARD')
            return
        if p.cadence=='demand':
            if not self.payouts and len(self.initial_trade_days)<p.qualifying_days:
                return
            self.pay(quotes,field,at,net,net,'ON_DEMAND')
            return
        due=at>=self.next_review if p.cadence=='14d' else month_end
        if not due:
            if p.early_lock and not self.wait_locked and net>=CAPITAL*p.early_lock-EPS:
                self.flatten(quotes,field,at,'EARLY_CYCLE_LOCK')
                self.observe(self.balance,at)
                if not self.failure and self.pull_booked(at)>=CAPITAL*p.target-EPS:
                    self.wait_locked=True
                    self.profit_locks.append(dict(at=at,review=self.next_review,balance=self.balance))
            return
        paid=self.pay(quotes,field,at,net if p.account=='instant' else booked,net,
                      'MONTH_END' if p.cadence=='monthly' else 'BIWEEKLY')
        self.review_receipts.append(dict(at=at,eligible_profit=net,paid=paid))
        if p.cadence=='14d':
            self.next_review=review_schedule(at,self.next_review)
        if not paid:
            self.wait_locked=False

    def step(self,at):
        if self.policy.account=='protected':
            return super().step(at)
        # Use the same order engine, but re-arm daily pauses at the next UTC
        # anchor and apply the selected program's balance/equity day basis.
        self.at=at
        quotes,marks=self.tape.prices(at)
        day,month=at//DAY,iso(at)[:7]
        if self.month!=month:
            self.month,self.month_net,self.locked=month,0.,False
        self.fund(marks)
        self.opening_stops(quotes)
        if self.failure:
            return
        if self.day!=day:
            self.day,self.paused=day,False
            self.day_open=self.equity(marks,'o') if self.policy.equity_anchor else self.balance
        self.observe(self.equity(marks,'o'),at)
        if self.failure:
            return
        self.payout(quotes,'o',at)
        if self.failure:
            return
        # A scheduled close and payout takes precedence over new fills at this instant.
        if not self.locked and not self.wait_locked and not self.paused and self.daily_cap_day!=day:
            if not self.payouts or self.payouts[-1]['at']!=at:
                for signal in self.signals.get(at,()):
                    self.enter(signal,quotes,marks)
        when=at+HOUR
        self.observe(self.adverse_bound(quotes,marks),when,peak=False)
        if self.failure:
            return
        self.interval_exits(quotes,when)
        if self.failure:
            return
        self.observe(self.equity(marks,'c'),when)
        if self.failure:
            return
        self.payout(quotes,'c',when,month_end=when%DAY==0 and iso(when)[:7]!=month)
        if self.failure:
            return
        self.observe(self.equity(marks,'c'),when)
        self.monthly['ending_balance']=self.balance
        self.monthly['ending_equity']=self.last_equity


def series(name,policy,start,end):
    tape,signals,trail,profile=CONTEXT
    c=CycleCampaign(tape,signals,trail,start,end,'FUNDED',profile=profile,policy=policy)
    bare=c.run()
    return dict(name=name,policy=asdict(policy),start=start,end=end,
                terminated=bare['failure'] is not None,failure=bare['failure'],failure_at=bare['failure_at'],
                firm_failure=c.firm_failure,min_equity=bare['min_equity'],drawdown=bare['drawdown'],
                ending_equity=bare['equity'],ending_balance=c.balance,trailing_peak=c.trailing_peak,
                payouts=c.payouts,early_locks=c.profit_locks,reviews=c.review_receipts,
                warnings=c.warning_outcomes,months=bare['months'],counters=bare['counters'],
                entries=len(c.entries),trades=len(c.trades))


def replacement_run(name,policy,initial):
    tape,signals,trail,profile=CONTEXT
    segments=[initial]
    attempts=[]
    stopped=initial['failure_at']
    for attempt_number in (1,2):
        if stopped is None or stopped+HOUR>=END:
            break
        # A replacement fee buys an evaluation, even if a previous evaluation failed.
        then=stopped+HOUR
        challenge=CeilingCampaign(tape,signals,trail,then,END,'PHASE_1',profile=profile)
        for at in range(then,END,HOUR):
            challenge.step(at)
            if challenge.failure or challenge.stage=='FUNDED':
                break
        phases=challenge.phases
        funded_at=phases[-1]['passed_at'] if len(phases)==2 else None
        stopped=getattr(challenge,'failure_at',None)
        attempts.append(dict(number=attempt_number,start=then,fee=240.,
                             phase1=phases[0]['passed_at'] if phases else None,
                             funded_at=funded_at,failure=challenge.failure,failure_at=stopped))
        if funded_at is not None and funded_at+HOUR<END:
            funded=series(name,policy,funded_at+HOUR,END)
            funded['replacement_attempt']=attempt_number
            segments.append(funded)
            stopped=funded['failure_at']
    return dict(attempts=attempts,segments=segments)


def play(task):
    name,policy=task
    result={'pinned':series(name,policy,START,END), 'full':series(name,policy,PUBLIC_START,END),
            '2024':series(name,policy,PUBLIC_START,START)}
    if policy.account=='active':
        result['replacement']=replacement_run(name,policy,result['pinned'])
    if policy.account=='instant':
        result['purchases']=[series(name,policy,epoch,epoch+365*DAY)
                             for epoch in (archive.epoch(f'2025-{m:02}-01') for m in range(1,13))]
    return name,result


def measure(result):
    pays=result['payouts']
    amounts=[p['cash80'] for p in pays]
    start=result['start']
    stopped=result['failure_at'] if result['terminated'] else result['end']
    return dict(days=(stopped-start)/DAY,firm_failure=result['firm_failure'],failure=result['failure'],
                payouts=len(pays),paying_months=len({p['month'] for p in pays}),
                avg_cash=mean(amounts) if amounts else None,
                avg_gross=mean(p['gross'] for p in pays) if pays else None,cash=sum(amounts),
                interval=mean((b['at']-a['at'])/DAY for a,b in zip(pays,pays[1:])) if len(pays)>1 else None,
                first=(pays[0]['at']-start)/DAY if pays else None,
                max_drawdown=result['drawdown'],ending_equity=result['ending_equity'])


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('--output',type=Path,default=OUT/'receipt.json.gz')
    parser.add_argument('--download',action='store_true')
    args=parser.parse_args()
    b=(BASELINE/'receipt.json.gz').read_bytes()
    saved=json.loads(gzip.decompress(b))
    c=(CEILING/'receipt.json.gz').read_bytes()
    locked=json.loads(gzip.decompress(c))
    if sha256(b).hexdigest()!=locked['baseline_sha256'] or locked['promoted']!=47:
        raise ValueError('Cell 47 benchmark changed')
    cell=next(r for r in locked['ranked'] if r['id']==47)
    profile=deepcopy(saved['profile'])
    profile['risk_per_trade'].update(zip(PHASES,cell['base']))
    profile['evaluation_ramp'].update(sprint_risk=dict(zip(PHASES,cell['sprint'])),sprint_trigger=cell['trigger'])

    # Restore the full archive first so a fresh checkout can reproduce the frozen subset too.
    if args.download:
        frozen_months=archive.MONTHS
        archive.MONTHS=MONTHS
        try:
            archive.main(SYMBOL_UNIVERSE)
        finally:
            archive.MONTHS=frozen_months
    # Reuse the exact frozen market and signal state for the primary 23 months.
    original,_=archive.load_campaign(SYMBOL_UNIVERSE,variable_funding=True)
    original_tape=Tape(original,SYMBOL_UNIVERSE)
    raw,trail=raw_lineup(original_tape.trade)
    pinned=macro_filter(original_tape.trade,raw,SYMBOL_UNIVERSE)
    if engine_counts(raw)!=saved['raw_signals'] or engine_counts(pinned)!=saved['gated_signals']:
        raise ValueError('Primary signal state differs from Cell 47')
    archive.MONTHS=MONTHS
    sources,inputs=archive.load_campaign(SYMBOL_UNIVERSE,variable_funding=True)
    manifests={(r['kind'],r['symbol'],r['month'],r.get('supplement_date')):r for r in inputs}
    if any(manifests.get((r['kind'],r['symbol'],r['month'],r.get('supplement_date')))!=r for r in saved['inputs']):
        raise ValueError('Primary input hash differs from Cell 47')
    tape=Tape(sources,SYMBOL_UNIVERSE)
    early,initial_trail=raw_lineup(tape.trade,PUBLIC_START,START)
    first=macro_filter(tape.trade,early,SYMBOL_UNIVERSE)
    signals={**first,**pinned}
    h4={s:{**initial_trail[s],**trail[s]} for s in SYMBOL_UNIVERSE}
    global CONTEXT
    CONTEXT=tape,signals,h4,profile

    tasks=[('F-PROTECTED-CONTROL',CONTROL)]
    for name,p in MATCHED.items():
        for risk in (.0065,.008,.0095):
            tasks.append((f'{name}/{risk:.2%}',replace(p,base_risk=risk)))
    for label,cadence,lock in (('14d-lock','14d',.03),('14d-review','14d',0.),
                              ('monthly','monthly',0.),('cft','cft',0.)):
        tasks.append((f'MATCHED-0.55%/{label}',Policy('matched',.0055,cadence,.03,.05,early_lock=lock)))
        for risk in (.009,.010,.011):
            active=Policy('active',risk,cadence,.03,.05,early_lock=lock,headroom=False)
            tasks.append((f'ACTIVE-{risk:.2%}/{label}',active))
            tasks.append((f'ACTIVE-SAFETY-{risk:.2%}/{label}',replace(active,headroom=True)))
    with ProcessPoolExecutor(max_workers=4) as pool:
        results=dict(pool.map(play,tasks))
    control=measure(results['F-PROTECTED-CONTROL']['pinned'])
    if control['payouts']!=7 or abs(control['cash']-2688.099544814414)>1e-7 or control['failure']:
        raise ValueError(f'Protected rolling control drift: {control}')
    args.output.parent.mkdir(parents=True,exist_ok=True)
    payload=dict(schema='cell47-instant-and-biweekly/v1',base='169c6373fa79ad3ab2a30faf0d34be8777fe3175',
                 pinned_ceiling_sha256=sha256(c).hexdigest(),inputs=inputs,results=results)
    args.output.write_bytes(gzip.compress(json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    for name,values in results.items():
        print(name,json.dumps(measure(values['pinned']),allow_nan=False),flush=True)


if __name__=='__main__':
    main()
