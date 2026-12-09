"""Final matched E-relative guard and first-withdrawal ignition comparison."""
from argparse import ArgumentParser
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, dataclass
from hashlib import sha256
import json
from pathlib import Path
from statistics import median

import crypto_prop_2step_campaign as fills
from crypto_prop_2step_campaign import CAPITAL, DAY, iso
from crypto_prop_2step_data import HOUR
from crypto_prop_profiles import PHASES
from crypto_prop_ten_coin import engine_counts
from crypto_prop_v2 import EPS, stats
from crypto_prop_v2_intrabar import market_day
from crypto_prop_v2_lifecycle import (
    STRESS, LifecycleCampaign, Policy, load_window, pinned_inputs, prepare_breakouts, save_receipt,
    stressed_signals, templates_for, validate_control,
)

FIRST_MIN = .02*CAPITAL
DATA = None


@dataclass(frozen=True)
class FinalTier:
    guard: bool = False
    ignition: float = 0.
    first_target: float = .0225
    first_wait_days: int = 0
    recovered_risk: float = .0025


def daily_trigger(value, day_open):
    return value <= day_open*.965+EPS


def arm(lifecycle, tier=None):
    return dict(lifecycle=lifecycle, tier=tier or FinalTier())


FUNDED = Policy(cycle_harvest=.02,cycle_flat=False,cycle_retain=.1,rolling_days=30,
                cost_limit=.12,cost_stage='FUNDED',funded_buffer=.0125)
RELATIVE = Policy(**{**asdict(FUNDED),'phase1_fvg_short':'relative'})
ARMS = {
    'V1': arm(Policy()),
    'V1-plus-F-protected-rolling': arm(FUNDED),
    'E-relative-plus-F-protected-rolling': arm(RELATIVE),
    'E-relative-guard-plus-F-protected-rolling': arm(RELATIVE,FinalTier(guard=True)),
    'Guard-ignition-requested': arm(RELATIVE,FinalTier(guard=True,ignition=.0085,
                                                      first_wait_days=14,recovered_risk=.0038)),
    'Guard-ignition-provider-aligned': arm(RELATIVE,FinalTier(guard=True,ignition=.0085)),
}


class FinalCampaign(LifecycleCampaign):
    def __init__(self,*args,tier,minutes,**kwargs):
        super().__init__(*args,**kwargs)
        self.tier = tier
        self.minutes = minutes
        self.guard_events = []

    def risk_fraction(self,equity):
        if self.stage!='FUNDED' or not self.tier.ignition:
            return super().risk_fraction(equity)
        if self._entry_context is None:
            raise ValueError('Funded sizing requires a current entry')
        signal,quotes = self._entry_context
        # Permanent transition is keyed to a committed debit. The usual
        # liquidity screen, static headroom cap and final lot rounding apply.
        if not self.payouts:
            fraction = self.tier.ignition
        else:
            fraction = self.tier.recovered_risk if self.reduced else self.profile['risk_per_trade']['FUNDED']
        return self.finalize_entry_risk(fraction,equity,signal,quotes)

    def cycle_eligible(self,at):
        if self.tier.ignition and not self.payouts and self.tier.first_wait_days:
            return at-self.cycle_anchor>=self.tier.first_wait_days*DAY
        return super().cycle_eligible(at)

    def cycle_target(self):
        if self.tier.ignition and not self.payouts:
            return self.tier.first_target*CAPITAL
        return super().cycle_target()

    def cycle_minimum_debit(self):
        if self.tier.ignition and not self.payouts:
            return FIRST_MIN
        return super().cycle_minimum_debit()

    def guard_exit(self,at,value,quotes,field,source):
        # A sum of hourly extremes can be asynchronous. Only synchronized
        # observations or the booked exit balance can establish a breach here.
        if source!='hourly-adverse-bound':
            self.observe(value,at,peak=False)
            if self.failure:
                return
        self.pending_guard = None
        self.paused = True
        symbols = list(self.positions)
        self.flatten(quotes,field,at,'FLOATING_DAILY_GUARD_350')
        self.observe(self.balance,at)
        self.pending_guard = None
        self.guard_events.append(dict(at=at,stage=self.stage,day_open=self.day_open,value=value,
                                      filled_balance=self.balance,source=source,symbols=symbols))

    def observed_equity(self,quotes,marks,field,at,source):
        value = self.equity(marks,field)
        if daily_trigger(value,self.day_open) and not self.paused:
            self.guard_exit(at,value,quotes,field,source)
        else:
            self.observe(value,at)

    def minute_guard(self,at,quotes):
        symbols = list(self.positions)
        if not symbols or not all(self.minutes.get(s,{}).get(at) is not None for s in symbols):
            return False
        favorable = {s:quotes[s]['o'] for s in symbols}
        for t in range(at,at+HOUR,60):
            trade = {s:self.minutes[s][t][0] for s in self.positions}
            mark = {s:self.minutes[s][t][1] for s in self.positions}
            self.observed_equity(trade,mark,'o',t,'minute-open')
            if self.paused or self.failure or not self.positions:
                return True
            for s,p in list(self.positions.items()):
                b = trade[s]
                side = p.signal.side
                opening = b['o']
                if self.stop_touched(p,b):
                    stop = opening if side*(opening-p.stop)<=0 else p.stop
                    reason = ('OPEN_STOP' if side*(opening-p.stop)<=0 else
                              'TRAIL_STOP' if p.protected and p.stop!=p.entry else
                              'BE_STOP' if p.protected else 'STOP')
                    self.exit(s,stop,t+60,reason)
                    continue
                edge = b['h'] if side>0 else b['l']
                favorable[s] = side*max(side*favorable[s],side*edge)
                if p.target is not None and side*(edge-p.target)>=0:
                    self.take_target(s,p.target,t+60)
            self.observed_equity(trade,mark,'c',t+60,'minute-close')
            if self.paused or self.failure or not self.positions:
                return True
        # Keep runner trailing on the inherited hourly clock.
        completed = {s:{**quotes[s],'h':max(favorable[s],quotes[s]['o']),
                        'l':min(favorable[s],quotes[s]['o'])} for s in self.positions}
        self.interval_exits(completed,at+HOUR)
        return True

    def portfolio_interval(self,at,quotes,marks):
        bounded = self.adverse_bound(quotes,marks)
        if daily_trigger(bounded,self.day_open) and not self.paused:
            if self.minute_guard(at,quotes):
                return
            # An hourly adverse bound can overstate concurrent floating loss.
            # Preserve it as the conservative screen and transact against the
            # worst same-hour quote or resting stop, never at an invented 3.5% fill.
            conservative = {}
            for s,p in self.positions.items():
                bar,side = quotes[s],p.signal.side
                if self.stop_touched(p,bar):
                    price = bar['o'] if side*(bar['o']-p.stop)<=0 else p.stop
                else:
                    price = bar['l'] if side>0 else bar['h']
                conservative[s] = {'c':price}
            if self.positions:
                self.guard_exit(at+HOUR,bounded,conservative,'c','hourly-adverse-bound')
                return
        self.observe(bounded,at+HOUR,peak=False)
        if not self.failure:
            self.interval_exits(quotes,at+HOUR)

    def step(self,at):
        if not self.tier.guard or self.stage not in PHASES:
            return super().step(at)
        self.at = at
        quotes,marks = self.tape.prices(at)
        day,month = at//DAY,iso(at)[:7]
        if self.month!=month:
            self.month,self.month_net,self.locked=month,0.,False
        self.fund(marks)
        self.opening_stops(quotes)
        if self.day!=day:
            self.day,self.day_open,self.paused=day,self.balance,False
        self.observed_equity(quotes,marks,'o',at,'hour-open')
        if self.failure:
            return
        self.payout(quotes,'o',at)
        if self.failure:
            return
        if not self.paused and not self.locked and at>=self.ready:
            for signal in self.signals.get(at,()):
                self.enter(signal,quotes,marks)
        when=at+HOUR
        self.portfolio_interval(at,quotes,marks)
        if self.failure:
            return
        self.observed_equity(quotes,marks,'c',when,'hour-close')
        if self.failure:
            return
        self.payout(quotes,'c',when)
        if when%DAY==0 and iso(when)[:7]!=month:
            self.payout(quotes,'c',when,month_end=True)
        self.observe(self.equity(marks,'c'),when)
        self.monthly['ending_balance']=self.balance
        self.monthly['ending_equity']=self.last_equity
        if not self.failure:
            self.advance(quotes,when)

    def run(self):
        result=super().run()
        if self.tier.guard:
            result['guard_events']=self.guard_events
        return result


def take_minutes(windows):
    output,inputs = {},[]
    for window in windows:
        day,s = window.split(':',1)
        e = []
        for kind in ('klines','markPriceKlines'):
            data,manifest = market_day(s,kind,day)
            e.append(data)
            inputs.append(manifest)
        fields = ('o','h','l','c')
        output.setdefault(s,{}).update({t:tuple(dict(zip(fields,d[t])) for d in e) for t in e[0]})
    return output,inputs


def estimate(evaluation,funded,continuous):
    result=stats(evaluation,funded,continuous)
    first=[(c['payouts'][0]['at']-c['start'])/DAY for c in evaluation if c['payouts']]
    large=[(p['at']-c['start'])/DAY for c in evaluation
           if (p:=next((p for p in c['payouts'] if p['gross']>=FIRST_MIN-EPS),None))]
    repeats=sum(len(c['payouts'])>=2 for c in evaluation)
    actual_breaches=sum(c['failure'] in ('DAILY_LOSS','STATIC_LOSS')
                        for c in [*evaluation,*funded,continuous])
    guard=[g for c in evaluation for g in c.get('guard_events',())]
    result.update(first_median=median(first) if first else None, large_first_median=median(large) if large else None,
                  large_first_paths=len(large), repeat_paid_paths=repeats, firm_breaches_all=actual_breaches,
                  cohort_cash80=sum(p['cash80'] for c in evaluation for p in c['payouts']),
                  floating_guard_exits=len(guard),
                  minute_guard_exits=sum(g['source'].startswith('minute') for g in guard))
    return result


def run_arm(job):
    name,config,stress=job
    tape,offers,trail,profile,templates,extension,minutes=DATA
    old=fills.TAKER,fills.SLIP
    try:
        fills.TAKER *= stress.get('commission',1.)
        fills.SLIP *= stress.get('slippage',1.)
        signals=stressed_signals(offers,stress) if stress else offers

        def replay(c):
            return FinalCampaign(tape,signals,trail,c['start'],c['end'],c['initial'],
                                 lifecycle=config['lifecycle'],tier=config['tier'],profile=profile,
                                 stress=stress,extension=extension,minutes=minutes).run()

        ev=[replay(c) for c in templates['evaluation']]
        fund=[replay(c) for c in templates['funded']]
        continuous=replay(templates['continuous'])
        return name,dict(policy={k:asdict(v) for k,v in config.items()},stress=stress,
                         summary=estimate(ev,fund,continuous),evaluation=ev,funded=fund,continuous=continuous)
    finally:
        fills.TAKER,fills.SLIP=old


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('--window',choices=('pinned','prior-2024','confirmation-2023'),default='pinned')
    parser.add_argument('--scenarios',type=Path)
    parser.add_argument('--minute-window',action='append',default=[],metavar='DATE:SYMBOL')
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    ceiling,cell,saved,profile=pinned_inputs()
    start,end,inputs,tape,raw,trail,offers=load_window(args.window,False)
    if args.window=='pinned' and (inputs!=saved['inputs'] or engine_counts(raw)!=saved['raw_signals']
                                 or engine_counts(offers)!=saved['gated_signals']):
        raise ValueError('Pinned replay market data or signals changed')
    templates=templates_for(start,end,pinned=saved if args.window=='pinned' else None)
    minutes,minute_inputs=take_minutes(args.minute_window) if args.window=='prior-2024' else ({},[])
    global DATA
    DATA=tape,offers,trail,profile,templates,prepare_breakouts(tape,offers,trail),minutes
    jobs=[(n,p,{}) for n,p in ARMS.items()]
    if args.scenarios:
        scenarios={**STRESS,**json.loads(args.scenarios.read_text())}
        jobs += [(f'{n}/{key}',ARMS[n],s) for n in
                 ('V1-plus-F-protected-rolling','Guard-ignition-requested','Guard-ignition-provider-aligned')
                 for key,s in scenarios.items()]
    with ProcessPoolExecutor(max_workers=4) as pool:
        results=dict(pool.map(run_arm,jobs))
    if args.window=='pinned':
        validate_control(results['V1'],cell,saved)
    save_receipt(args.output,dict(schema='cell47-guard-ignition/v1',window=args.window,inputs=inputs,
                                 minute_inputs=minute_inputs,ceiling_sha256=sha256(ceiling).hexdigest(),
                                 results=results))
    for name,b in results.items():
        print(name,json.dumps(b['summary'],allow_nan=False),flush=True)


if __name__=='__main__':
    main()
