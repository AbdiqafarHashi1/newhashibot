"""Matched Cell 47 continuation: breakout quality, joint risk and eligible cash."""
from argparse import ArgumentParser
from collections import defaultdict, deque
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, dataclass, replace
from hashlib import sha256
import json
from pathlib import Path

import crypto_prop_2step_campaign as fills
import crypto_prop_2step_data as archives
from crypto_prop_2step_campaign import CAPITAL, DAY, END, START, Tape, iso
from crypto_prop_2step_signals import DONCHIAN, FVG, aggregate
from crypto_prop_ceiling_sweep import metrics
from crypto_prop_profiles import PHASES
from crypto_prop_ten_coin import PULLBACK, SYMBOL_UNIVERSE, compact, engine_counts, macro_filter, raw_lineup
from crypto_prop_v2 import EPS, stats
from crypto_prop_v2_refined import (
    FRESH_END, FRESH_MONTHS, FRESH_START, ResearchCampaign, pinned_inputs, save_receipt,
    stressed_signals, templates_for,
)

HOUR = archives.HOUR
FOLDER = Path(__file__).resolve().parents[3]/'docs/research/crypto-prop-v2-lifecycle-20261209'
STRESS = {
    'spread': {'slippage': 2.},
    'cost-combined': {'commission': 1.25, 'slippage': 2., 'stop_extra': .0005},
    'execution-combined': {'delay_entry': 1, 'delay_target': True, 'missed': .05, 'rounding': True},
}


@dataclass(frozen=True)
class Policy:
    breakout_atr: float = 0.
    cost_limit: float = 0.
    cost_stage: str = ''
    joint_risk: float = 0.
    eligibility: bool = False
    cycle_harvest: float = 0.
    cycle_flat: bool = True
    cycle_retain: float = 0.
    funded_buffer: float = 0.
    phase2_without_c2: bool = False
    phase2_c2_retest: bool = False
    funded_engines: tuple = ()
    rolling_days: int = 0
    phase1_fvg_short: str = ''
    phase_sprint_engines: bool = False
    funded_residual_fraction: float = .25


CONTROL = Policy(eligibility=True)
F_CYCLE = Policy(cycle_harvest=.0125, cycle_retain=.25)
POLICIES = {
    'V1': Policy(),
    'V1-waiting': CONTROL,
    'E-breakout-half-ATR': replace(CONTROL, breakout_atr=.5),
    'E-breakout-one-ATR': replace(CONTROL, breakout_atr=1.),
    'E-correlated-stop-budget': replace(CONTROL, joint_risk=1.5),
    'E-phase1-fvg-cost': replace(CONTROL, cost_limit=.12, cost_stage='PHASE_1'),
    'F-cost-budget': replace(CONTROL, cost_limit=.12, cost_stage='FUNDED'),
    'F-guard-headroom': replace(CONTROL, funded_buffer=.0125),
    'F-cycle-booked': F_CYCLE,
    'F-cycle-marked': replace(F_CYCLE, cycle_flat=False),
    'F-cycle-full-debit': replace(F_CYCLE, cycle_retain=0.),
    'F-cycle-cost-budget': replace(F_CYCLE, cost_limit=.12, cost_stage='FUNDED'),
    'E-verification-without-c2': replace(CONTROL, phase2_without_c2=True),
    'E-verification-c2-retest': replace(CONTROL, phase2_c2_retest=True),
    'F-c2-c6': replace(CONTROL, funded_engines=(DONCHIAN,PULLBACK)),
    'F-c2-c1': replace(CONTROL, funded_engines=(DONCHIAN,FVG)),
    'F-c2-only': replace(CONTROL, funded_engines=(DONCHIAN,)),
    'F-recent-profit': replace(F_CYCLE, cycle_harvest=.02, cycle_flat=False, cycle_retain=.1,
                               rolling_days=30),
    'F-recent-profit-with-cost': replace(F_CYCLE, cycle_harvest=.02, cycle_flat=False, cycle_retain=.1,
                                         rolling_days=30,cost_limit=.12,cost_stage='FUNDED'),
    'E-phase1-fvg-short-off': replace(CONTROL, phase1_fvg_short='off'),
    'E-phase1-fvg-short-relative': replace(CONTROL, phase1_fvg_short='relative'),
    'E-phase-engine-sprint': replace(CONTROL, phase_sprint_engines=True),
    'E-phase-sprint-and-fvg': replace(CONTROL, phase_sprint_engines=True, phase1_fvg_short='off'),
}
CONTEXT = None


def breakout_extension(bar, previous, atr, side):
    if atr <= 0 or len(previous) != 55:
        return None
    edge = max(p['h'] for p in previous) if side > 0 else min(p['l'] for p in previous)
    return side*(bar['c']-edge)/atr


def prepare_breakouts(tape, offers, trail):
    wanted = {s: defaultdict(set) for s in tape.symbols}
    for at, signals in offers.items():
        for signal in signals:
            if signal.engine == DONCHIAN:
                wanted[signal.symbol][at].add(signal.side)
    quality = {}
    for symbol in tape.symbols:
        prior = deque(maxlen=55)
        for bar in aggregate(list(tape.trade[symbol].values()), 4):
            at = bar['t']+4*HOUR
            for side in wanted[symbol].get(at, ()):
                width = trail[symbol].get(at)
                if width:
                    quality[symbol, at, side] = breakout_extension(bar, prior, width, side)
            prior.append(bar)
    return quality


def retest_offers(signals, tape, extension):
    scheduled = defaultdict(list)
    for at, group in signals.items():
        for signal in group:
            if signal.engine!=DONCHIAN:
                scheduled[at].append(signal)
                continue
            displacement = extension.get((signal.symbol,at,signal.side))
            if displacement is None:
                continue
            close = tape.trade[signal.symbol][at-HOUR]['c']
            # Enter on a retracement of half the confirmed breakout displacement.
            # Evaluate hourly opens only. Expire if the pre-committed stop is crossed.
            trigger = close-signal.side*min(displacement,.75)*signal.stop/4
            stop = close-signal.side*signal.stop
            for h in range(6):
                then = at+h*HOUR
                quote = tape.trade[signal.symbol].get(then)
                if quote is None or signal.side*(quote['o']-stop)<=0:
                    break
                if signal.side*(quote['o']-trigger)<=0:
                    scheduled[then].append(signal)
                    break
    return scheduled


def gross_cycle_debit(booked, liquidation_profit, flat_balance, reserve, minimum, retain):
    distributable = min(booked, liquidation_profit)
    if distributable < minimum-EPS:
        return 0.
    debit = min(distributable*(1-retain), flat_balance-reserve)
    # Require the actual withdrawal request to represent at least 0.75%.
    return debit if debit >= .0075*CAPITAL-EPS else 0.


def eligible(now, anchor, entry_days):
    elapsed = now-anchor
    return elapsed >= 30*DAY or len(entry_days) >= 15


def max_incremental_risk(budget, committed, requested):
    return min(requested, max(0., budget-committed))


class LifecycleCampaign(ResearchCampaign):
    def __init__(self, *args, profile, lifecycle, stress, extension, retests=None, detailed=False):
        policy = {'stress': stress}
        if lifecycle.eligibility:
            policy['eligibility_days'] = 30
        super().__init__(*args,profile=profile,policy=policy,detailed=detailed)
        self.lifecycle = lifecycle
        self.extension = extension
        self.cycle_anchor = self.start
        self.cycle_balance = CAPITAL
        self.cycle_days = set()
        self.joint_events = []
        self.retests = retests
        self.cycle_cash = deque()
        self.minimum_funded_observation = None

    def step(self, at):
        original = self.signals
        if self.lifecycle.phase2_c2_retest and self.stage=='PHASE_2':
            offers = list(self.retests.get(at, ()))
            self.signals = {at: sorted(offers, key=lambda s: ((FVG,DONCHIAN,PULLBACK).index(s.engine),
                                                              SYMBOL_UNIVERSE.index(s.symbol),-s.side))}
        try:
            super().step(at)
        finally:
            self.signals = original

    def book(self,amount,kind):
        super().book(amount,kind)
        if self.stage=='FUNDED' and self.lifecycle.rolling_days:
            if self.cycle_cash and self.cycle_cash[-1][0]==self.at:
                t,net = self.cycle_cash.pop()
                self.cycle_cash.append((t,net+amount))
            else:
                self.cycle_cash.append((self.at,amount))

    def advance(self, quotes, when):
        prior = self.stage
        super().advance(quotes, when)
        if prior in PHASES and self.stage == 'FUNDED':
            self.cycle_anchor = when
            self.cycle_balance = self.balance
            self.cycle_days.clear()
            self.cycle_cash.clear()

    def enter(self, signal, quotes, marks):
        p = self.lifecycle
        if ((self.stage=='PHASE_2' and p.phase2_without_c2 and signal.engine==DONCHIAN)
                or (self.stage=='FUNDED' and p.funded_engines and signal.engine not in p.funded_engines)):
            self.counters['engine_stage_excluded'] += 1
            return
        if self.stage=='PHASE_1' and p.phase1_fvg_short and signal.engine==FVG and signal.side<0:
            if p.phase1_fvg_short=='off':
                self.counters['fvg_short_rejected'] += 1
                return
            _,btc_day,_ = self.rank_data.features('BTCUSDT',self.at)
            _,symbol_day,_ = self.rank_data.features(signal.symbol,self.at)
            if symbol_day >= min(0.,btc_day):
                self.counters['fvg_short_rejected'] += 1
                return
        if p.breakout_atr and self.stage=='PHASE_2' and signal.engine==DONCHIAN:
            extension = self.extension.get((signal.symbol,self.at,signal.side))
            if extension is None or extension < p.breakout_atr-EPS:
                self.counters['unconfirmed_c2_breakout'] += 1
                return
        if p.cost_limit and self.stage==p.cost_stage:
            engines = (FVG,) if self.stage=='PHASE_1' else (FVG,PULLBACK)
            if signal.engine in engines:
                raw, fill, stop = self.entry_prices(signal,quotes)
                distance = signal.side*(fill-stop)
                if distance>0 and 2*(fills.TAKER+fills.SLIP)*raw/distance > p.cost_limit:
                    self.counters['cost_limit_reject'] += 1
                    return
        before = len(self.entries)
        super().enter(signal,quotes,marks)
        if self.stage=='FUNDED' and len(self.entries)>before:
            self.cycle_days.add(self.at//DAY)

    def observe(self,value,at,peak=True):
        low = self.minimum_funded_observation
        if self.stage=='FUNDED' and (low is None or value<low['value']):
            self.minimum_funded_observation = dict(
                value=value, observed_at=at, hour=self.at, adverse_bound=not peak,
                balance=self.balance, day_open=self.day_open,
                positions=[dict(symbol=s, side=p.signal.side, entry=p.entry, opened=p.opened,
                                quantity=p.quantity, stop=p.stop, target=p.target)
                           for s,p in self.positions.items()])
        super().observe(value,at,peak)

    def remaining_stop_cost(self, pos, mark):
        side = pos.signal.side
        stop = pos.stop*(1-side*(fills.SLIP+.0005))
        return pos.quantity*max(0., side*(mark-stop)+fills.TAKER*stop)

    def finalize_entry_risk(self,fraction,equity,signal,quotes):
        if equity<=0:
            return 0.
        p = self.lifecycle
        if p.phase_sprint_engines and self.stage in PHASES:
            sprint_engine = DONCHIAN if self.stage=='PHASE_1' else FVG
            if signal.engine!=sprint_engine:
                fraction = min(fraction,self.profile['risk_per_trade'][self.stage])
        matching = [pos for pos in self.positions.values() if pos.signal.side==signal.side]
        if self.stage in PHASES and p.joint_risk and matching:
            reserved = sum(self.remaining_stop_cost(pos,self.tape.mark[pos.signal.symbol][self.at]['o'])
                           for pos in matching)
            budget = equity*self.profile['risk_per_trade'][self.stage]*p.joint_risk
            cap = max_incremental_risk(budget,reserved,equity*fraction)/equity
            if cap < fraction-EPS:
                self.counters['joint_risk_capped'] += 1
                if self.detailed:
                    self.joint_events.append(dict(at=self.at, stage=self.stage, symbol=signal.symbol,
                                                  reserved=reserved, uncapped=equity*fraction, granted=equity*cap))
            fraction = cap
        if self.stage=='FUNDED' and p.funded_buffer:
            floor = CAPITAL*(1+self.profile['static_floor_guard'])
            remaining = max(0., equity-floor)
            if remaining < CAPITAL*p.funded_buffer:
                reserved = sum(self.remaining_stop_cost(pos,self.tape.mark[pos.signal.symbol][self.at]['o'])
                               for pos in self.positions.values())
                cap = max_incremental_risk(p.funded_residual_fraction*remaining,reserved,equity*fraction)/equity
                if cap < fraction-EPS:
                    self.counters['funded_guard_headroom_capped'] += 1
                fraction = cap
        return super().finalize_entry_risk(fraction,equity,signal,quotes)

    def cycle_eligible(self, at):
        return eligible(at,self.cycle_anchor,self.cycle_days)

    def cycle_target(self):
        return self.lifecycle.cycle_harvest*CAPITAL

    def cycle_minimum_debit(self):
        return .0075*CAPITAL

    def payout(self, quotes, field, at, month_end=False):
        p = self.lifecycle
        if self.stage!='FUNDED' or not p.cycle_harvest:
            return super().payout(quotes,field,at,month_end)
        # Delegate guard reconciliation and observations. This experimental
        # policy owns the debit, so the inherited monthly payout is suppressed.
        prior_lock = self.locked
        self.locked = True
        try:
            super().payout(quotes,field,at,month_end)
        finally:
            self.locked = prior_lock
        if self.failure or self.paused or self.locked or (self.positions and p.cycle_flat):
            return
        if not self.cycle_eligible(at):
            return
        liquidation = self.liquidation_value(quotes,field)
        floor = self.payout_floor()+.015*CAPITAL
        booked = self.balance-self.cycle_balance
        if p.rolling_days:
            cutoff = at-p.rolling_days*DAY
            while self.cycle_cash and self.cycle_cash[0][0]<cutoff:
                self.cycle_cash.popleft()
            booked = sum(value for _,value in self.cycle_cash)
        debit = gross_cycle_debit(booked,booked+liquidation-self.balance,
                                  liquidation,floor,self.cycle_target(),p.cycle_retain)
        if debit < self.cycle_minimum_debit()-EPS:
            return
        self.flatten(quotes,field,at,'CYCLE_HARVEST')
        self.observe(self.balance,at)
        if self.failure or self.balance-debit<floor-EPS:
            self.counters['cycle_harvest_failed_after_close'] += 1
            return
        cash_before = self.balance
        self.balance -= debit
        self.payouts.append(dict(at=at,month=self.month,trigger='CYCLE_HARVEST',gross=debit,
                                 cash80=.8*debit,cash90=.9*debit))
        self.monthly['gross_debit'] += debit
        self.monthly['target_locks'] += 1
        self.peak = max(self.balance,self.peak-debit)
        self.day_open -= debit/.95
        self._month_debits += debit
        self.harvests.append(dict(at=at,prior_cycle_at=self.cycle_anchor,trading_days=len(self.cycle_days),
                                  balance_before=cash_before,post_debit=self.balance,payout=debit))
        self.cycle_anchor,self.cycle_balance = at,self.balance
        self.cycle_days.clear()
        self.cycle_cash.clear()
        # Cool off the rest of the UTC calendar month, matching V1's lock.
        # The next withdrawal is still subject to a new waiting period.
        self.locked = True
        self.monthly_excursion(quotes,field,at)

    def run(self):
        result = super().run()
        if self.minimum_funded_observation is not None:
            result['minimum_funded_observation'] = self.minimum_funded_observation
        if self.detailed:
            result['joint_risk_events'] = self.joint_events
        return result


def run_variant(job):
    name, policy, stress = job
    tape, signals, trail, profile, templates, extension, retests = CONTEXT
    old = fills.TAKER,fills.SLIP
    try:
        fills.TAKER *= stress.get('commission',1.)
        fills.SLIP *= stress.get('slippage',1.)
        offered = stressed_signals(signals,stress) if stress else signals
        retest = stressed_signals(retests,stress) if stress else retests
        if stress.get('delay_entry'):
            delay = stress['delay_entry']*HOUR
            extension = {(s,t+delay,side):v for (s,t,side),v in extension.items()}

        def replay(t):
            return LifecycleCampaign(tape,offered,trail,t['start'],t['end'],t['initial'],
                                     profile=profile,lifecycle=policy,stress=stress,extension=extension,
                                     retests=retest,detailed=name in ('V1','V1-waiting')).run()

        ev = [replay(t) for t in templates['evaluation']]
        fund = [replay(t) for t in templates['funded']]
        continuous = replay(templates['continuous'])
        o = stats(ev,fund,continuous)
        duration = [(e['payouts'][0]['at']-e['start'])/DAY for e in ev if e['payouts']]
        o['first_payout_times_days'] = duration
        o['repeat_paid_paths'] = sum(len(e['payouts'])>=2 for e in ev)
        retained = {k:sum(c['counters'].get(k,0) for c in [*ev,*fund,continuous])
                    for k in ('unconfirmed_c2_breakout','cost_limit_reject','joint_risk_capped',
                              'funded_guard_headroom_capped','engine_stage_excluded','fvg_short_rejected')}
        return name, dict(policy=asdict(policy),stress=stress,summary=o,counters=retained,
                          evaluation=ev,funded=fund,continuous=continuous)
    finally:
        fills.TAKER,fills.SLIP = old


def validate_control(control, cell, saved):
    if [metrics(c) for c in control['evaluation']] != cell['cases']:
        raise ValueError('V1 Evaluation control mismatch')
    for actual,expected in zip([*control['funded'],control['continuous']], [*saved['funded'],saved['funded_continuous']]):
        if {k:v for k,v in compact(actual).items() if k not in ('v2_audit','detail','joint_risk_events','minimum_funded_observation')}!=expected:
            raise ValueError('V1 Funded control mismatch')


def load_window(window, download):
    if window=='confirmation-2023':
        archives.MONTHS = tuple(f'2023-{m:02}' for m in range(6,13))
        start,end = archives.epoch('2023-10-01'),archives.epoch('2024-01-01')
    elif window=='prior-2024':
        archives.MONTHS = FRESH_MONTHS
        start,end = FRESH_START,FRESH_END
    else:
        start,end = START,END
    if download:
        archives.main(SYMBOL_UNIVERSE)
    markets,inputs = archives.load_campaign(SYMBOL_UNIVERSE,variable_funding=True)
    tape = Tape(markets,SYMBOL_UNIVERSE)
    raw,trail = raw_lineup(tape.trade,start,end)
    offers = macro_filter(tape.trade,raw,SYMBOL_UNIVERSE)
    return start,end,inputs,tape,raw,trail,offers


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--window',choices=('pinned','prior-2024','confirmation-2023','staggered'),default='pinned')
    parser.add_argument('--download',action='store_true')
    parser.add_argument('--manifest',type=Path)
    parser.add_argument('--stress',action='store_true')
    parser.add_argument('--scenarios',type=Path)
    parser.add_argument('--arms',nargs='+',choices=POLICIES)
    parser.add_argument('--output',type=Path,required=True)
    args = parser.parse_args()
    if args.window!='pinned' and not args.manifest:
        parser.error('Additional periods require a frozen manifest')
    if args.stress and not args.manifest:
        parser.error('Stress validation requires a frozen manifest')
    ceiling,cell,saved,profile = pinned_inputs()
    start,end,inputs,tape,raw,trail,offers = load_window(args.window,args.download)
    if args.window in ('pinned','staggered') and (inputs!=saved['inputs'] or engine_counts(raw)!=saved['raw_signals']
                                  or engine_counts(offers)!=saved['gated_signals']):
        raise ValueError('Frozen market data or signals changed')
    templates = templates_for(start,end,pinned=saved if args.window in ('pinned','staggered') else None)
    if args.window=='staggered':
        # Days 0–89 of each evaluation path are isolated from adjacent starts.
        # Follow-up to day 180 preserves separately reported payout censoring.
        templates['evaluation'] = [dict(start=t,end=min(end,t+180*DAY),initial='PHASE_1')
                                   for t in range(start+45*DAY,end-90*DAY+1,90*DAY)]
    global CONTEXT
    extension = prepare_breakouts(tape,offers,trail)
    CONTEXT = tape,offers,trail,profile,templates,extension,retest_offers(offers,tape,extension)
    chosen = {k:POLICIES[k] for k in (args.arms or POLICIES)}
    if args.manifest:
        chosen = {k:Policy(**p) for k,p in json.loads(args.manifest.read_text())['policies'].items()}
    jobs = [('V1',Policy(),{}),*((k,v,{}) for k,v in chosen.items() if k!='V1')]
    if args.stress:
        scenarios = json.loads(args.scenarios.read_text()) if args.scenarios else STRESS
        jobs += [(f'{k}/{label}',p,s) for k,p in chosen.items() for label,s in scenarios.items()]
    with ProcessPoolExecutor(max_workers=4) as workers:
        results = dict(workers.map(run_variant,jobs))
    if args.window=='pinned':
        validate_control(results['V1'],cell,saved)
    save_receipt(args.output,dict(schema='cell47-lifecycle/v1',window=args.window,
                                 ceiling_sha256=sha256(ceiling).hexdigest(),inputs=inputs,results=results))
    for name,arm in results.items():
        print(name,json.dumps(arm['summary'],allow_nan=False),flush=True)


if __name__=='__main__':
    main()
