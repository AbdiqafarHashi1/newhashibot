"""Isolated Cell 47 V2 research. No runtime imports or provider writes.

Replay the exact pinned CFT tape. Hourly opens/closes are executable observation
points; OHLC extrema cannot establish synchronized intrabar portfolio equity.
"""
from argparse import ArgumentParser
from bisect import bisect_left
from collections import Counter, defaultdict
from copy import deepcopy
from itertools import combinations
import gzip
from hashlib import sha256
import json
from math import log, sqrt
from pathlib import Path
from statistics import mean, pstdev

from crypto_prop_2step_campaign import CAPITAL, SLIP, TAKER, Tape, iso
from crypto_prop_2step_data import HOUR, load_campaign
from crypto_prop_2step_signals import DAY, DONCHIAN
from crypto_prop_ceiling_sweep import (
    BASELINE, OUT as CEILING, CeilingCampaign, metrics, row_stats,
)
from crypto_prop_profiles import PHASES, slot_allows
from crypto_prop_ten_coin import (
    ROOT, SYMBOL_UNIVERSE, compact, engine_counts, macro_filter, raw_lineup,
)

OUT = ROOT / 'crypto-prop-v2-20261209'
EPS = 1e-7
MILESTONES = (.5, .75, 1., 1.25, 1.35, 1.5, 2.)
VARIANTS = {
    'V1': (),
    'E1': ('rank',),
    'E4_exit': ('exit',),
    'E4_size': ('size',),
    'Eval_V2': ('rank', 'exit', 'size'),
    'F2_roll': ('roll',),
    'F2_month_end': ('month_end',),
    'F4_reserve': ('reserve',),
    'F4_throttle': ('throttle',),
    'Funded_V2': ('roll', 'month_end', 'reserve', 'throttle'),
    'Combined_V2': ('rank', 'exit', 'size', 'roll', 'month_end', 'reserve', 'throttle'),
}


def clip(x, lo=-3., hi=3.):
    return min(hi, max(lo, x))


def profit_floor(peak):
    return .025 if peak >= .035-EPS else .0175 if peak >= .025-EPS else None


def peak_throttle(reduced, equity, peak, allow_recovery=True):
    if reduced:
        return not (allow_recovery and equity >= peak*.985-EPS)
    return equity <= peak*.965+EPS


def reserve_floor(static_guard):
    return CAPITAL*(1+static_guard+.015)


def target_risk(base, equity, remaining, risk_unit, net_unit):
    if not (0 < remaining <= .015*CAPITAL+EPS and net_unit > 0 and equity > 0):
        return base
    # 5bp of starting capital is a predeclared execution buffer.
    return min(base, (remaining+.0005*CAPITAL)*risk_unit/net_unit/equity)


def net_at_exit(fill, distance, side, reward):
    closing = (fill+side*reward*distance)*(1-side*SLIP)
    return side*(closing-fill)-TAKER*(fill+closing)


def expected_target_net(fill, distance, side, engine):
    if engine == DONCHIAN:
        # Only credit the half target and an executable entry-price exit for
        # the runner; do not assume future uncapped gains.
        return .5*(net_at_exit(fill,distance,side,1.5)+net_at_exit(fill,distance,side,0.))
    return net_at_exit(fill,distance,side,1.35)


class RankData:
    def __init__(self, tape):
        self.tape = tape
        self.clocks = {s: sorted(tape.funding[s]) for s in tape.symbols}
        self.cache = {}

    def features(self, symbol, at):
        key = symbol,at
        if key not in self.cache:
            # Only confirmed hourly closes strictly before the entry.
            prices = [self.tape.trade[symbol][at-i*HOUR]['c'] for i in range(25,0,-1)]
            returns = [log(b/a) for a,b in zip(prices,prices[1:])]
            self.cache[key] = (sum(returns[-4:]),sum(returns),max(pstdev(returns),1e-6))
        return self.cache[key]

    def prior_funding(self, symbol, at):
        clocks = self.clocks[symbol]
        i = bisect_left(clocks,at)-1
        return self.tape.funding[symbol][clocks[i]] if i >= 0 else (8,0.)


class V2Campaign(CeilingCampaign):
    def __init__(self, *args, profile, flags=(), rank_data=None, minimum_days=0):
        super().__init__(*args, profile=profile)
        self.flags = frozenset(flags)
        self.rank_data = rank_data or RankData(self.tape)
        self.minimum_days = minimum_days
        self.audit = {'stage_peaks':{}, 'positions':[], 'slot_events':[], 'funded_months':{}}
        self._position_audit = {}
        self._history = defaultdict(list)
        self._days = defaultdict(set)
        self._entry_context = None
        self._offer_at = None
        self._month_key = None
        self._month_ref = CAPITAL
        self._month_peak = 0.
        self._month_debits = 0.

    def eligible(self, signal, quotes, marks):
        if not slot_allows(self.profile,signal.symbol,self.positions) or self.btc_blocks(signal):
            return False
        _,fill,stop = self.entry_prices(signal,quotes)
        gross = sum(marks[s]['o']*p.quantity for s,p in self.positions.items())
        return stop > 0 and signal.side*(fill-stop)>0 and 10*self.equity(marks,'o') > gross

    def score(self, signal, quotes):
        b4,b24,bvol = self.rank_data.features('BTCUSDT',self.at)
        _,a24,avol = self.rank_data.features(signal.symbol,self.at)
        side = signal.side
        btc = .5*(clip(side*b4/(2*bvol))+clip(side*b24/(sqrt(24)*bvol)))
        relative = clip(side*(a24-b24)/(sqrt(24*(avol**2+bvol**2))))
        _,fill,stop = self.entry_prices(signal,quotes)
        distance = side*(fill-stop)
        if distance <= 0 or stop <= 0:
            return -1e9
        history = self._history[(self.stage,signal.engine)]
        # Zero gross-R prior with 20 pseudo observations; no future or
        # cross-cohort training. Estimate holding time from prior closed trades.
        gross_r = sum(row[0] for row in history)/(len(history)+20)
        holding = mean(row[1] for row in history) if history else (48 if signal.engine==DONCHIAN else 12)
        interval,rate = self.rank_data.prior_funding(signal.symbol,self.at)
        friction = (2*(TAKER+SLIP)*fill + side*rate*fill*holding/max(interval,1))/distance
        return (btc+relative+clip(gross_r-friction))/3

    def audit_offers(self, quotes, marks):
        if self._offer_at == self.at:
            return
        self._offer_at = self.at
        offers = self.signals.get(self.at,())
        if len(offers)<2 or self.stage not in PHASES:
            return
        eligible = [s for s in offers if self.eligible(s,quotes,marks)]
        capacity = 0
        for size in (1,2):
            for subset in combinations(eligible,size):
                occupied = list(self.positions)
                for signal in subset:
                    if not slot_allows(self.profile,signal.symbol,occupied):
                        break
                    occupied.append(signal.symbol)
                else:
                    capacity = size
                    break
        self.audit['slot_events'].append(dict(
            at=self.at,stage=self.stage,offered=len(offers),eligible=len(eligible),
            capacity=capacity,competing=len(eligible)>=2 and len(eligible)>capacity,
            occupied=list(self.positions),
            candidates=[(s.engine,s.symbol,s.side) for s in eligible],
        ))

    def enter(self, signal, quotes, marks):
        self.audit_offers(quotes,marks)
        before = len(self.entries)
        self._entry_context = (signal,quotes)
        try:
            super().enter(signal,quotes,marks)
        finally:
            self._entry_context = None
        if len(self.entries)>before:
            p = self.positions[signal.symbol]
            self._days[self.stage].add(self.at//DAY)
            self._position_audit[signal.symbol] = dict(
                stage=self.stage,engine=signal.engine,symbol=signal.symbol,side=signal.side,
                opened=self.at,entry=p.entry,distance=p.distance,quantity=p.quantity,
                mfe=0.,mae=0.,gross=0.,net=0.,
            )

    def excursion(self,symbol,price):
        row = self._position_audit.get(symbol)
        if row is not None:
            r = row['side']*(price-row['entry'])/row['distance']
            row['mfe'] = max(row['mfe'],r)
            row['mae'] = min(row['mae'],r)

    def interval_exits(self, quotes, when):
        for symbol,p in list(self.positions.items()):
            bar,side = quotes[symbol],p.signal.side
            self.excursion(symbol,bar['o'])
            if self.stop_touched(p,bar):
                # Same-hour stop-first: never credit an unobservable favorable
                # extreme after the stop. Opening gap handled by the base replay.
                self.excursion(symbol,bar['o'] if side*(bar['o']-p.stop)<=0 else p.stop)
            else:
                favorable = bar['h' if side>0 else 'l']
                adverse = bar['l' if side>0 else 'h']
                if p.target is not None and p.signal.engine!=DONCHIAN:
                    favorable = side*min(side*favorable,side*p.target)
                self.excursion(symbol,favorable)
                self.excursion(symbol,adverse)
        super().interval_exits(quotes,when)

    def exit(self,symbol,reference,when,reason,*,fraction=1.):
        self.excursion(symbol,reference)
        super().exit(symbol,reference,when,reason,fraction=fraction)
        row = self._position_audit.get(symbol)
        if row is None:
            return
        trade = self.trades[-1]
        self.excursion(symbol,trade['exit'])
        row['net'] += trade['net']
        row['gross'] += trade['net']+trade['fees']+trade['slippage']-trade['funding']
        if symbol not in self.positions:
            row.update(closed=when,reason=reason)
            self.audit['positions'].append(row)
            self._history[(row['stage'],row['engine'])].append(
                (row['gross']/(row['distance']*row['quantity']),max(1.,(when-row['opened'])/HOUR)))
            del self._position_audit[symbol]

    def observe(self,value,at,peak=True):
        prior = self.reduced
        super().observe(value,at,peak)
        if 'throttle' in self.flags and self.stage=='FUNDED' and not self.failure:
            self.reduced = peak_throttle(prior,value,self.peak,peak)

    def risk_fraction(self,equity):
        base = super().risk_fraction(equity)
        if self.stage=='FUNDED':
            return (.0038 if self.reduced else .0055) if 'throttle' in self.flags else base
        if 'size' not in self.flags or self._entry_context is None:
            return base
        if len(self._days[self.stage]) < self.minimum_days:
            return base
        signal,quotes = self._entry_context
        _,fill,stop = self.entry_prices(signal,quotes)
        distance = signal.side*(fill-stop)
        if distance<=0 or stop<=0:
            return base
        exit_stop = stop*(1-signal.side*SLIP)
        risk_unit = signal.side*(fill-exit_stop)+TAKER*(fill+exit_stop)
        net_unit = expected_target_net(fill,distance,signal.side,signal.engine)
        remaining = CAPITAL*(1+self.profile['eval_targets'][self.stage])-self.liquidation_value(quotes,'o')
        result = target_risk(base,equity,remaining,risk_unit,net_unit)
        if result < base-EPS:
            self.counters['v2_target_sized'] += 1
        return result

    def payout_floor(self):
        floor = super().payout_floor()
        return max(floor,reserve_floor(self.profile['static_floor_guard'])) if 'reserve' in self.flags else floor

    def reset_month(self,ref):
        self._month_ref,self._month_peak,self._month_debits = ref,0.,0.

    def monthly_excursion(self,quotes,field,at):
        gain = (self.liquidation_value(quotes,field)+self._month_debits-self._month_ref)/CAPITAL
        self._month_peak = max(self._month_peak,gain)
        row = self.audit['funded_months'].setdefault(self.month,dict(start_liquidatable=self._month_ref))
        row.update(peak=self._month_peak,end=gain,giveback=self._month_peak-gain,observed_at=at)
        return gain

    def advance(self,quotes,when):
        prior = self.stage
        if prior in PHASES:
            value = self.liquidation_value(quotes,'c')
            self.audit['stage_peaks'][prior] = max(self.audit['stage_peaks'].get(prior,CAPITAL),value)
            if 'exit' in self.flags and len(self._days[prior])<self.minimum_days:
                return
        super().advance(quotes,when)
        if prior!=self.stage and self.stage=='FUNDED':
            self.reset_month(CAPITAL)

    def payout(self,quotes,field,at,month_end=False):
        prior = self.stage
        if prior in PHASES:
            value = self.liquidation_value(quotes,field)
            self.audit['stage_peaks'][prior] = max(self.audit['stage_peaks'].get(prior,CAPITAL),value)
            # V1 already uses liquidatable equity at hourly close in advance().
            # The extra opening check is after guard reconciliation, not a
            # fictitious simultaneous intrabar high across coins.
            super().payout(quotes,field,at,month_end)
            if ('exit' in self.flags and field=='o' and not self.failure and not self.paused
                    and at>=self.ready and len(self._days[prior])>=self.minimum_days):
                self.advance({s:{**bar,'c':bar['o']} for s,bar in quotes.items()},at)
            return
        gain = self.monthly_excursion(quotes,field,at)
        before = len(self.payouts)
        super().payout(quotes,field,at,month_end)
        if len(self.payouts)>before:
            self._month_debits += self.payouts[-1]['gross']
        elif 'roll' in self.flags and not self.failure and not self.locked and not self.paused and not getattr(self,'pending_guard',None):
            floor = profit_floor(self._month_peak)
            hard = gain>=.04-EPS
            rolling = floor is not None and gain<=floor+EPS
            if hard or rolling:
                trigger = 'V2_MONTHLY_HARD' if hard else 'V2_ROLLING_FLOOR'
                self.flatten(quotes,field,at,trigger)
                self.observe(self.balance,at)
                # Actual closed net, not the ideal threshold fill; exclude
                # month-start floating inventory from distributable gain.
                closed_gain = self.balance+self._month_debits-self._month_ref
                gross = min(self.month_net,closed_gain)
                minimum = .04 if hard else min(floor,self.month_end_goal)
                self.locked = True
                self.monthly['target_locks'] += 1
                if (not self.failure and gross>=CAPITAL*minimum-EPS
                        and self.balance-gross>=self.payout_floor()-EPS):
                    self.payouts.append(dict(at=at,month=self.month,trigger=trigger,gross=gross,
                                             cash80=.8*gross,cash90=.9*gross))
                    self.monthly['gross_debit'] += gross
                    self.balance -= gross
                    self.peak = max(self.balance,self.peak-gross)
                    self.day_open -= gross/.95
                    self._month_debits += gross
                else:
                    self.counters['v2_rolling_screened'] += 1
        self.monthly_excursion(quotes,field,at)

    def step(self,at):
        self.at = at
        quotes,marks = self.tape.prices(at)
        key = iso(at)[:7]
        if self._month_key!=key:
            self._month_key = key
            self.reset_month(self.liquidation_value(quotes,'o'))
        for symbol in list(self.positions):
            self.excursion(symbol,quotes[symbol]['o'])
        original = self.signals
        offers = original.get(at,())
        if 'rank' in self.flags and self.stage in PHASES and len(offers)>=2:
            # Python's stable sort retains V1 order for exact ties.
            self.signals = {at:sorted(offers,key=lambda s:-self.score(s,quotes))}
        try:
            super().step(at)
        finally:
            self.signals = original

    def run(self):
        result = super().run()
        self.audit['open_positions_censored'] = list(self._position_audit.values())
        result['v2_audit'] = self.audit
        return result


def audit_summary(evaluation,funded,continuous):
    near = Counter()
    milestones = defaultdict(Counter)
    slots = Counter()
    unique_competing = set()
    unique_multi_eligible = set()
    near_cases = []
    for case in evaluation:
        audit = case['v2_audit']
        if len(case['phases'])<2:
            stage = 'PHASE_2' if case['phases'] else 'PHASE_1'
            target = .05 if stage=='PHASE_2' else .08
            gap = target-(audit['stage_peaks'].get(stage,CAPITAL)/CAPITAL-1)
            near_cases.append(dict(start=iso(case['start']),stage=stage,peak_pct=100*(audit['stage_peaks'].get(stage,CAPITAL)/CAPITAL-1),gap_pct=100*gap,failure=case['failure']))
            for distance in (.005,.01,.02):
                if gap<=distance+EPS:
                    near[f'{stage}:{distance}'] += 1
        for p in audit['positions']:
            if p['stage'] not in PHASES:
                continue
            key = p['stage']+':'+p['engine']
            row = milestones[key]
            row['closed'] += 1
            for r in MILESTONES:
                if p['mfe']>=r-EPS:
                    row[f'mfe_{r}'] += 1
                    if p['net']<0:
                        row[f'mfe_{r}_then_net_loss'] += 1
            for r in MILESTONES:
                if p['mae']<=-r+EPS:
                    row[f'mae_{r}'] += 1
        for event in audit['slot_events']:
            slots['multi_offer_cohort_bars'] += 1
            if event['eligible']>=2:
                slots['multi_eligible_cohort_bars'] += 1
                unique_multi_eligible.add(event['at'])
            if event['competing']:
                slots['competing_cohort_bars'] += 1
                unique_competing.add(event['at'])
    slots['unique_competing_market_bars'] = len(unique_competing)
    slots['unique_multi_eligible_market_bars'] = len(unique_multi_eligible)
    def months(cases):
        return [dict(start=iso(c['start']),month=m,paid=any(p['month']==m for p in c['payouts']),**v) for c in cases
                for m,v in c['v2_audit']['funded_months'].items()]
    standalone, continuous_rows = months(funded), months([continuous])
    def givebacks(rows):
        return dict(unpaid_peak_1_5_to_3_99=sum(not r['paid'] and .015<=r['peak']<.04 for r in rows),
                    unpaid_peak_2_5_to_3_99=sum(not r['paid'] and .025<=r['peak']<.04 for r in rows),
                    unpaid_armed_floor_crossed=sum(not r['paid'] and profit_floor(r['peak']) is not None and r['end']<=profit_floor(r['peak']) for r in rows))
    return dict(near_misses=dict(near),near_miss_cases=near_cases,mfe_by_stage_engine=dict(milestones),
                slot_contention=dict(slots),standalone_months=standalone,
                continuous_months=continuous_rows,standalone_givebacks=givebacks(standalone),
                continuous_givebacks=givebacks(continuous_rows))


def stats(evaluation,funded,continuous):
    s = row_stats([metrics(c) for c in evaluation])
    s.update(standalone_months_paid=sum(bool(c['payouts']) for c in funded),
             standalone_cash80=sum(p['cash80'] for c in funded for p in c['payouts']),
             standalone_failures=sum(bool(c['failure']) for c in funded),
             continuous_paid_months=len({p['month'] for p in continuous['payouts']}),
             continuous_cash80=sum(p['cash80'] for p in continuous['payouts']),
             continuous_equity=continuous['equity'],continuous_min_equity=continuous['min_equity'],
             continuous_failure=continuous['failure'],continuous_drawdown=continuous['drawdown'])
    s['continuous_cash80_plus_equity'] = s['continuous_cash80']+s['continuous_equity']
    s['prepass_firm_breaches'] = sum(len(c['phases'])<2 and c['failure'] in ('STATIC_LOSS','DAILY_LOSS') for c in evaluation)
    s['prepass_failure_reasons'] = dict(Counter(c['failure'] or 'OPEN_AT_CUTOFF' for c in evaluation if len(c['phases'])<2))
    s['continuous_payout_timestamps'] = [p['at'] for p in continuous['payouts']]
    return s


def qualification(candidate,baseline):
    o,b = candidate['overall'],baseline['overall']
    safety = dict(no_postpass_firm_breaches=o['firm_breaches']==0,
                  no_extra_postpass_guard_stops=o['guard_stops']<=b['guard_stops'],
                  no_extra_prepass_firm_breaches=candidate['prepass_firm_breaches']<=baseline['prepass_firm_breaches'],
                  standalone_survival=candidate['standalone_failures']==0,
                  continuous_survival=candidate['continuous_failure'] is None,
                  payout_paths_at_least_baseline=o['paid']>=b['paid'],
                  payout_conversion_at_least_90pct=bool(o['full']) and o['paid']/o['full']>=.9)
    evaluation = dict(at_least_12_passes=o['full']>=12,
                      median_under_30=o['median_days'] is not None and o['median_days']<30,
                      faster_passes=o['under30']>b['under30'],
                      year_2025_no_regression=candidate['2025']['full']>=baseline['2025']['full'],
                      year_2026_no_regression=candidate['2026']['full']>=baseline['2026']['full'])
    funded = dict(more_continuous_paying_months=candidate['continuous_paid_months']>baseline['continuous_paid_months'],
                  no_standalone_payout_count_regression=candidate['standalone_months_paid']>=baseline['standalone_months_paid'],
                  no_continuous_cash_regression=candidate['continuous_cash80']>=baseline['continuous_cash80']-EPS,
                  no_cash_plus_equity_regression=candidate['continuous_cash80_plus_equity']>=baseline['continuous_cash80_plus_equity']-EPS)
    return dict(safety=safety,evaluation=evaluation,funded=funded,
                evaluation_replay_gate=all(safety.values()) and all(evaluation.values()),
                funded_replay_gate=all(safety.values()) and all(funded.values()),
                combined_replay_gate=all(safety.values()) and all(evaluation.values()) and all(funded.values()),
                promotion_authorized=False,
                promotion_blockers=['reused overlapping tape','hourly execution approximation','provider rules and demo execution not independently qualified'])


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--diagnostics-only',action='store_true')
    parser.add_argument('--output-dir',type=Path,default=OUT)
    parser.add_argument('--minimum-trading-days',type=int,default=0,
                        help='Pinned CFT model has no specified minimum; nonzero is an explicit sensitivity, not provider verification.')
    args = parser.parse_args()
    if args.minimum_trading_days<0:
        parser.error('minimum days cannot be negative')
    ceiling_bytes = (CEILING/'receipt.json.gz').read_bytes()
    ceiling = json.loads(gzip.decompress(ceiling_bytes))
    saved_bytes = (BASELINE/'receipt.json.gz').read_bytes()
    saved = json.loads(gzip.decompress(saved_bytes))
    if sha256(saved_bytes).hexdigest()!=ceiling['baseline_sha256']:
        raise ValueError('Pinned Sprint-Only receipt hash changed')
    cell = next(row for row in ceiling['ranked'] if row['id']==47)
    if ceiling['promoted']!=47:
        raise ValueError('Cell 47 is not pinned winner')
    sources,inputs = load_campaign(SYMBOL_UNIVERSE,variable_funding=True)
    if inputs!=saved['inputs'] or len(inputs)!=790:
        raise ValueError('Pinned market inputs differ')
    tape = Tape(sources,SYMBOL_UNIVERSE)
    raw,trail = raw_lineup(tape.trade)
    signals = macro_filter(tape.trade,raw,SYMBOL_UNIVERSE)
    if engine_counts(raw)!=saved['raw_signals'] or engine_counts(signals)!=saved['gated_signals']:
        raise ValueError('Pinned signal universe changed')
    profile = deepcopy(saved['profile'])
    profile['risk_per_trade'].update(zip(PHASES,cell['base']))
    profile['evaluation_ramp'].update(sprint_risk=dict(zip(PHASES,cell['sprint'])),sprint_trigger=cell['trigger'])
    templates = saved['attribution_controls']['sprint_only']['evaluation']
    rank_data = RankData(tape)
    bundles = {}
    funded_cache = {}
    for name,flags in VARIANTS.items():
        if args.diagnostics_only and name!='V1':
            continue
        p = deepcopy(profile)
        if 'month_end' in flags:
            p['payout_harvest']['month_end_min'] = .015
        def replay(template):
            return V2Campaign(tape,signals,trail,template['start'],template['end'],template['initial'],
                              profile=p,flags=flags,rank_data=rank_data,minimum_days=args.minimum_trading_days).run()
        evaluation = [replay(c) for c in templates]
        funded_key = tuple(f for f in flags if f in ('roll','month_end','reserve','throttle'))
        if funded_key not in funded_cache:
            funded_cache[funded_key] = ([replay(c) for c in saved['funded']],replay(saved['funded_continuous']))
        funded,continuous = funded_cache[funded_key]
        if name=='V1':
            if [metrics(c) for c in evaluation]!=cell['cases']:
                raise ValueError('Cell 47 evaluation control did not reproduce')
            for actual,expected in zip([*funded,continuous],[*saved['funded'],saved['funded_continuous']]):
                if {k:v for k,v in compact(actual).items() if k!='v2_audit'}!=expected:
                    raise ValueError('Cell 47 Funded control did not reproduce')
        bundles[name] = dict(flags=flags,summary=stats(evaluation,funded,continuous),
                             audit=audit_summary(evaluation,funded,continuous),
                             evaluation=evaluation,funded=funded,continuous=continuous)
        print(name,json.dumps(bundles[name]['summary'],allow_nan=False),flush=True)
    args.output_dir.mkdir(parents=True,exist_ok=True)
    for name,b in bundles.items():
        b['qualification'] = qualification(b['summary'],bundles['V1']['summary'])
    receipt = dict(schema='cell47-v2-isolated/v1',ceiling_sha256=sha256(ceiling_bytes).hexdigest(),
                   input_count=len(inputs),minimum_days_model=args.minimum_trading_days,
                   observation='hourly executable opens/closes; stop-first excursion bounds',
                   unique_gated_market_bars_with_multiple_offers=sum(len(v)>=2 for v in signals.values()),
                   results=bundles)
    (args.output_dir/'receipt.json.gz').write_bytes(gzip.compress(json.dumps(receipt,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    lines = ['# Cell 47 V2 measured ablations','',
             '| Variant | Full passes | <30 days | Median days | 2025 | 2026 | Paying paths | Firm breaches | Guard stops | Standalone paid | Continuous paid | Cash 80% | End equity | Continuous failure |',
             '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|']
    for name,b in bundles.items():
        s = b['summary']; o = s['overall']
        lines.append(f"| {name} | {o['full']}/20 | {o['under30']} | {o['median_days']} | {s['2025']['full']}/12 | {s['2026']['full']}/8 | {o['paid']} | {o['firm_breaches']} | {o['guard_stops']} | {s['standalone_months_paid']}/23 | {s['continuous_paid_months']}/23 | {s['continuous_cash80']:.2f} | {s['continuous_equity']:.2f} | {s['continuous_failure']} |")
    lines += ['', '## Replay gates', '', '| Variant | Evaluation | Funded | Combined | Production promotion |', '|---|---|---|---|---|']
    for name,b in bundles.items():
        q=b['qualification']
        lines.append(f"| {name} | {q['evaluation_replay_gate']} | {q['funded_replay_gate']} | {q['combined_replay_gate']} | No |")
    lines += ['', 'Year split reuses development tape and overlapping starts; not fresh independent out-of-sample qualification.',
              'All payouts modeled; no provider approval or order submission. Raw attribution and excursion ledgers are in receipt.json.gz.']
    (args.output_dir/'RESULTS.md').write_text('\n'.join(lines)+'\n')


if __name__=='__main__':
    main()
