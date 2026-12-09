"""Matched Cell 47 attribution, research ablations and locked validation."""
from argparse import ArgumentParser
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from copy import deepcopy
import gzip
from hashlib import sha256
import json
from pathlib import Path

import crypto_prop_2step_data as archive
import crypto_prop_v2 as initial
import crypto_prop_2step_campaign as execution
from crypto_prop_2step_campaign import CAPITAL, DAY, END, SLIP, START, TAKER, Tape, iso
from crypto_prop_2step_signals import DONCHIAN, FVG
from crypto_prop_ceiling_sweep import metrics
from crypto_prop_profiles import PHASES
from crypto_prop_recovery import MAJORS
from crypto_prop_ten_coin import PULLBACK, SYMBOL_UNIVERSE, compact, engine_counts, macro_filter, raw_lineup

HOUR = archive.HOUR
EPS = initial.EPS
OUT = initial.OUT
NEAR = (.0025, .005, .0075, .01, .015, .02, .03)
LEVELS = (.005, .01, .015, .02, .025, .03, .035, .04, .05)
MILESTONES = (.25, .5, .75, 1., 1.25, 1.35, 1.5, 2., 2.5, 3., 4.)
CONTROL = 'V1'
POLICIES = {
    CONTROL: {},
    'E-engine-risk': {'risk_weights': {'PHASE_1': {FVG: .75}, 'PHASE_2': {DONCHIAN: .8}}},
    'E-slot-risk': {'second_slot': True},
    'E-engine-order': {'engine_order': True},
    'E-phase2-c6-target': {'phase2_target': 1.15},
    'E-daily-pause': {'daily_pause': True},
    'F-roll-checked': {'roll': 'every'},
    'F-roll-established': {'roll': 'after_first'},
    'F-early-harvest': {'early_harvest': .02},
    'F-reserve-cap': {'reserve': .015},
    'F-protected-28': {'protected_risk': .0028},
    'F-protected-peak': {'peak_reference': True},
    'F-partial-c1-c6': {'partial': (FVG, PULLBACK)},
    'F-engine-risk': {'risk_weights': {'FUNDED': {FVG: .75, PULLBACK: .75}}},
    'E-phase1-c2-priority': {'phase1_c2_priority': True},
    'E-phase2-c2-partial': {'phase2_c2_fraction': .65},
    'E-phase1-stalled-c1': {'phase1_c1_timeout': 72},
    'F-roll-reserve': {'roll': 'every', 'reserve': .015},
    'F-roll-eligibility': {'roll': 'every', 'eligibility_days': 30},
    'V1-eligibility': {'eligibility_days': 30},
}
FRESH_START = archive.epoch('2024-01-01')
FRESH_END = archive.epoch('2024-10-01')
FRESH_MONTHS = tuple(f'2023-{m:02}' for m in range(10, 13)) + tuple(f'2024-{m:02}' for m in range(1, 10))
_CONTEXT = None


def cap_risk_to_day(equity, existing_stop_risk, remaining_daily, fraction):
    if equity <= 0:
        return 0.
    return min(fraction, max(0., remaining_daily-existing_stop_risk)/equity)


def capped_debit(gross, flat_balance, floor, minimum):
    proposed = min(gross, flat_balance-floor)
    return proposed if proposed >= minimum-EPS else 0.


class ResearchCampaign(initial.V2Campaign):
    def __init__(self, *args, profile, policy, detailed=False):
        super().__init__(*args, profile=profile)
        self.policy = policy
        self.detailed = detailed
        self.stage_stats = {}
        self.month_stats = {}
        self.audit_slots = Counter()
        self.harvests = []
        self._partials = set()
        self._as_of_peak = {}
        self._pending_targets = {}
        self.stress = self.policy.get("stress", {})

    def begin_stage(self):
        self.stage_stats.setdefault(self.stage, dict(
            realized_peak=CAPITAL, liquidation_peak=CAPITAL, peak_at=self.ready,
            peak_phase=None, min_mark=CAPITAL, max_mark=CAPITAL, drawdown=0.,
            near_hours=Counter(), entries=0, opportunities=0, open_at_peak=[],
        ))
        return self.stage_stats[self.stage]

    def step(self, at):
        if self.detailed:
            self.begin_stage()
            quotes, marks = self.tape.prices(at)
            if self.stage == 'FUNDED':
                key = iso(at)[:7]
                self.month_stats.setdefault(key, dict(
                    starting_balance=self.balance, starting_mark=self.equity(marks, 'o'),
                    min_mark=self.equity(marks, 'o'), max_mark=self.equity(marks, 'o'),
                    highest_booked=self.balance, hours_above=Counter(), protected_hours=0,
                    protected_entries=0,
                ))
            else:
                self.stage_stats[self.stage]['opportunities'] += len(self.signals.get(at, ()))
        original = self.signals
        if self.policy.get('phase1_c2_priority') and self.stage == 'PHASE_1':
            offered = original.get(at, ())
            if len(offered)>1:
                self.signals = {at: sorted(offered, key=lambda signal: signal.engine != DONCHIAN)}
        try:
            super().step(at)
        finally:
            self.signals = original
        if self.detailed and self.stage == 'FUNDED' and self.month in self.month_stats:
            month = self.month_stats[self.month]
            month['protected_hours'] += int(self.reduced)
            value = self.audit['funded_months'].get(self.month, {}).get('end', 0.)
            for level in LEVELS:
                if value >= level-EPS:
                    month['hours_above'][str(level)] += 1

    def book(self, amount, kind):
        super().book(amount, kind)
        if not self.detailed:
            return
        if self.stage in PHASES:
            row = self.begin_stage()
            row['realized_peak'] = max(row['realized_peak'], self.balance)
        elif self.month in self.month_stats:
            row = self.month_stats[self.month]
            row['highest_booked'] = max(row['highest_booked'], self.balance)

    def observe(self, value, at, peak=True):
        prior = self.reduced
        super().observe(value, at, peak)
        if self.stage == 'FUNDED' and not self.failure and self.policy.get('peak_reference'):
            self.reduced = initial.peak_throttle(prior, value, self.peak, peak)
        if not self.detailed:
            return
        if self.stage in PHASES:
            row = self.begin_stage()
            row['min_mark'] = min(row['min_mark'], value)
            if peak:
                row['max_mark'] = max(row['max_mark'], value)
            row['drawdown'] = max(row['drawdown'], (row['max_mark']-value)/row['max_mark'])
        elif self.month in self.month_stats:
            row = self.month_stats[self.month]
            row['min_mark'] = min(row['min_mark'], value)
            if peak:
                row['max_mark'] = max(row['max_mark'], value)

    def stage_observation(self, quotes, field, at):
        if not self.detailed or self.stage not in PHASES:
            return
        row = self.begin_stage()
        value = self.liquidation_value(quotes, field)
        target = self.profile['eval_targets'][self.stage]
        if value > row['liquidation_peak']:
            row.update(liquidation_peak=value, peak_at=at, peak_phase=field,
                       open_at_peak=[dict(symbol=s, side=p.signal.side, quantity=p.quantity,
                                          entry=p.entry, stop=p.stop, target=p.target)
                                     for s, p in self.positions.items()],
                       peak_balance=self.balance, offers_at_peak=row['opportunities'])
        if field == 'c' and self._as_of_peak.get(self.stage) != at:
            self._as_of_peak[self.stage] = at
            for level in NEAR:
                if value/CAPITAL-1 >= target-level-EPS:
                    row['near_hours'][str(level)] += 1

    def advance(self, quotes, when):
        self.stage_observation(quotes, 'c', when)
        super().advance(quotes, when)

    def payout(self, quotes, field, at, month_end=False):
        self.stage_observation(quotes, field, at)
        first_payout_control = (self.policy.get('roll') == 'after_first' and not self.payouts
                                and not any(k in self.policy for k in ('early_harvest', 'reserve', 'eligibility_days')))
        if (self.stage != 'FUNDED' or first_payout_control
                or not any(k in self.policy for k in ('roll', 'early_harvest', 'reserve', 'eligibility_days'))):
            return super().payout(quotes, field, at, month_end)
        if getattr(self, 'pending_guard', None):
            # Reconcile original guards first. Prevent the unchanged payout path
            # from also harvesting when this policy owns the debit.
            was_locked = self.locked
            self.locked = True
            super().payout(quotes, field, at, month_end)
            self.locked = was_locked
        if self.failure or self.locked:
            return
        gain = self.monthly_excursion(quotes, field, at)
        flat = self.liquidation_value(quotes, field)
        realized = self.payout_basis(month_end)
        flat_basis = realized + flat - self.balance
        floor = self.payout_floor() + CAPITAL*self.policy.get('reserve', 0.)
        minimum = self.month_end_goal if month_end else self.mid_month_goal
        reason = 'MONTH_END' if month_end else 'MIDMONTH_4PCT'
        gross = flat_basis
        rolling = self.policy.get('roll')
        eligible_roll = rolling == 'every' or (rolling == 'after_first' and self.payouts)
        if not (realized >= CAPITAL*minimum-EPS and flat_basis >= CAPITAL*minimum-EPS):
            if month_end:
                return
            month_gross = min(self.month_net+flat-self.balance, flat+self._month_debits-self._month_ref)
            roll_floor = initial.profit_floor(self._month_peak) if eligible_roll else None
            early = self.policy.get('early_harvest')
            if eligible_roll and gain >= .04-EPS:
                minimum, reason = .04, 'REFINED_MONTHLY_HARD'
            elif roll_floor is not None and gain <= roll_floor+EPS:
                minimum, reason = max(.015, roll_floor-.005), 'REFINED_ROLL_FLOOR'
            elif early is not None and gain >= early-EPS:
                minimum, reason = early, 'REFINED_EARLY_HARVEST'
            else:
                return
            gross = month_gross
        if gross < minimum*CAPITAL-EPS:
            self.counters['harvest_screened_profit'] += 1
            return
        days = self.policy.get('eligibility_days')
        if days:
            cycle_start = self.payouts[-1]['at'] if self.payouts else (
                self.phases[-1]['passed_at'] if self.phases else self.start)
            trading = {e['at']//DAY for e in self.entries if e['stage']=='FUNDED'
                       and cycle_start <= e['at'] <= at}
            if at-cycle_start < days*DAY and len(trading) < 15:
                self.counters['harvest_screened_eligibility'] += 1
                return
        if 'reserve' in self.policy:
            # The eligibility threshold stays at V1's goal. A smaller debit
            # is permitted in this sensitivity if it reaches $375.
            debit = capped_debit(gross, flat, floor, .015*CAPITAL)
        else:
            debit = gross if flat-gross >= floor-EPS else 0.
        if not debit:
            self.counters['harvest_screened_reserve'] += 1
            return
        self.flatten(quotes, field, at, reason)
        self.observe(self.balance, at)
        if self.failure or self.balance-debit < floor-EPS:
            self.counters['harvest_screened_after_flatten'] += 1
            return
        self.payouts.append(dict(at=at, month=self.month, trigger=reason, gross=debit,
                                 cash80=.8*debit, cash90=.9*debit))
        self.monthly['gross_debit'] += debit
        self.monthly['target_locks'] += 1
        self.balance -= debit
        self.peak = max(self.balance, self.peak-debit)
        self.day_open -= debit/.95
        self._month_debits += debit
        self.locked = True
        self.harvests.append(dict(at=at, reason=reason, realized_distributable=gross,
                                  post_debit=self.balance, reserve_headroom=self.balance-floor))
        self.monthly_excursion(quotes, field, at)

    def risk_fraction(self, equity):
        risk = super().risk_fraction(equity)
        if self.stage == 'FUNDED' and self.reduced:
            risk = self.policy.get('protected_risk', risk)
        if self._entry_context is None:
            return risk
        signal, quotes = self._entry_context
        risk *= self.policy.get('risk_weights', {}).get(self.stage, {}).get(signal.engine, 1.)
        if self.policy.get('second_slot') and self.stage in PHASES and self.positions:
            existing = sum(
                p.quantity*max(0., p.signal.side*(quotes[s]['o']-p.stop)
                               +(SLIP+TAKER)*p.stop)
                for s, p in self.positions.items())
            floor = max(self.day_open*(1+self.profile['daily_loss_guard']),
                        CAPITAL*(1+self.profile['static_floor_guard']))
            risk = cap_risk_to_day(equity, existing, equity-floor, risk)
        return self.finalize_entry_risk(risk,equity,signal,quotes)

    def finalize_entry_risk(self, risk, equity, signal, quotes):
        if self.stress.get('rounding'):
            _, fill, stop = self.entry_prices(signal, quotes)
            stop_fill = stop*(1-signal.side*execution.SLIP)
            unit_risk = signal.side*(fill-stop_fill)+execution.TAKER*(fill+stop_fill)
            marks = self.tape.mark
            exposure = sum(marks[s][self.at]['o']*p.quantity for s,p in self.positions.items())
            lot = {'BTCUSDT': .001, 'ETHUSDT': .01, 'BNBUSDT': .01, 'SOLUSDT': .1}.get(signal.symbol, 1.)
            quantity = min(risk*equity/unit_risk, (10*equity-exposure)/fill)
            units = int(quantity/lot)*lot
            risk = units*unit_risk/equity if units*fill >= 25. else 0.
        return risk

    def enter(self, signal, quotes, marks):
        if self.policy.get('daily_pause') and self.paused:
            self.counters['research_daily_pause'] += 1
            return
        if self.detailed:
            if len(self.positions) >= self.profile['max_concurrent']:
                reason = 'slots'
            elif signal.symbol in self.positions:
                reason = 'duplicate'
            elif signal.symbol not in MAJORS and any(s not in MAJORS for s in self.positions):
                reason = 'beta'
            elif self.btc_blocks(signal):
                reason = 'btc_guard'
            else:
                reason = 'check_execution'
            self.audit_slots[(self.stage, signal.engine, reason)] += 1
        before = len(self.entries)
        super().enter(signal, quotes, marks)
        if len(self.entries)==before:
            return
        if self.detailed:
            row = self._position_audit[signal.symbol]
            row['risk_percent'] = self.entries[-1]['risk_pct']
            row['risk_tier'] = ('protected' if self.reduced else 'base') if self.stage=='FUNDED' else (
                'sprint' if row['risk_percent'] > 100*self.profile['risk_per_trade'][self.stage]+EPS else 'base')
            b4, b24, vol = self.rank_data.features('BTCUSDT', self.at)
            row['regime'] = ('up' if b24 > vol*24**.5 else 'down' if b24 < -vol*24**.5 else 'range')
            row['momentum_aligned'] = signal.side*b4 > 0
            if self.stage in PHASES:
                self.begin_stage()['entries'] += 1
            elif self.month in self.month_stats:
                self.month_stats[self.month]['protected_entries'] += int(self.reduced)

    def fixed_reward(self, engine):
        if self.stage == 'PHASE_2' and engine == PULLBACK and 'phase2_target' in self.policy:
            return self.policy['phase2_target']
        return super().fixed_reward(engine)

    def manage_partial(self, quotes, when, opening):
        for symbol, pos in list(self.positions.items()):
            if pos.signal.engine not in self.policy['partial'] or symbol in self._partials:
                continue
            bar = quotes[symbol]
            side = pos.signal.side
            if (opening and side*(bar['o']-pos.stop)<=0) or (not opening and self.stop_touched(pos,bar)):
                continue
            target = pos.entry + side*pos.distance
            price = bar['o' if opening else 'h' if side>0 else 'l']
            if side*(price-target)>=0:
                self.exit(symbol, target, when, 'RESEARCH_PARTIAL_1R', fraction=.30)
                self._partials.add(symbol)

    def opening_stops(self, quotes):
        if 'partial' in self.policy and self.stage=='FUNDED':
            self.manage_partial(quotes, self.at, True)
        super().opening_stops(quotes)
        for symbol, due in list(self._pending_targets.items()):
            if symbol in self.positions and due <= self.at:
                del self._pending_targets[symbol]
                self.execute_target(symbol,quotes[symbol]['o'],self.at)
        timeout = self.policy.get('phase1_c1_timeout')
        if self.stage=='PHASE_1' and timeout:
            for symbol,p in list(self.positions.items()):
                if (p.signal.engine==FVG and self.at-p.opened>=timeout*HOUR
                        and p.signal.side*(quotes[symbol]['o']-p.entry)<=.15*p.distance):
                    self.exit(symbol,quotes[symbol]['o'],self.at,'RESEARCH_STALLED_C1')

    def take_target(self, symbol, price, when):
        if self.stress.get('delay_target'):
            self._pending_targets.setdefault(symbol,self.at+HOUR)
            return True
        return self.execute_target(symbol,price,when)

    def execute_target(self, symbol, price, when):
        fraction = self.policy.get('phase2_c2_fraction')
        p = self.positions[symbol]
        if self.stage!='PHASE_2' or p.signal.engine!=DONCHIAN or fraction is None:
            return super().take_target(symbol,price,when)
        self.exit(symbol,price,when,'RESEARCH_TP1_PARTIAL',fraction=fraction)
        p.stop,p.target,p.protected = p.entry,None,True
        self.counters['stop_to_entry'] += 1
        return False

    def interval_exits(self, quotes, when):
        if 'partial' in self.policy and self.stage=='FUNDED':
            self.manage_partial(quotes, when, False)
        super().interval_exits(quotes, when)

    def exit(self, symbol, reference, when, reason, *, fraction=1.):
        stop_extra = self.stress.get('stop_extra', 0.)
        if stop_extra and reason in ('STOP','OPEN_STOP','BE_STOP','TRAIL_STOP'):
            reference *= 1-self.positions[symbol].signal.side*stop_extra
        super().exit(symbol, reference, when, reason, fraction=fraction)
        if fraction==1.:
            self._pending_targets.pop(symbol,None)
            self._partials.discard(symbol)

    def run(self):
        result = super().run()
        if self.detailed:
            result['detail'] = dict(stages=self.stage_stats, months=self.month_stats,
                                    slots=[{'stage':s,'engine':e,'reason':r,'count':n}
                                           for (s,e,r),n in sorted(self.audit_slots.items())])
        if self.harvests:
            result['harvests'] = self.harvests
        return result


def pinned_inputs():
    ceiling_bytes = (initial.CEILING/'receipt.json.gz').read_bytes()
    ceiling = json.loads(gzip.decompress(ceiling_bytes))
    saved_bytes = (initial.BASELINE/'receipt.json.gz').read_bytes()
    if sha256(saved_bytes).hexdigest()!=ceiling['baseline_sha256'] or ceiling['promoted']!=47:
        raise ValueError('Frozen baseline receipt mismatch')
    saved = json.loads(gzip.decompress(saved_bytes))
    cell = next(row for row in ceiling['ranked'] if row['id']==47)
    profile = deepcopy(saved['profile'])
    profile['risk_per_trade'].update(zip(PHASES,cell['base']))
    profile['evaluation_ramp'].update(sprint_risk=dict(zip(PHASES,cell['sprint'])),sprint_trigger=cell['trigger'])
    return ceiling_bytes, cell, saved, profile


def order_by_engine_cost(signals, tape):
    def score(signal):
        price = tape.trade[signal.symbol][at]['o']
        fill = price*(1+signal.side*SLIP)
        distance = signal.stop if signal.fill_relative else signal.side*(fill-signal.stop)
        return price/distance if distance > 0 else float('inf')

    ordered = {}
    for at, offered in signals.items():
        groups = defaultdict(list)
        for signal in offered:
            groups[signal.engine, signal.symbol in MAJORS].append(signal)
        groups = {k: iter(sorted(v, key=score)) for k,v in groups.items()}
        ordered[at] = [next(groups[s.engine,s.symbol in MAJORS]) for s in offered]
    return ordered


def stressed_signals(signals, stress):
    delay = stress.get('delay_entry', 0)*HOUR
    missed = stress.get('missed', 0.)
    return {at+delay: [s for s in group if not missed or
            int.from_bytes(sha256(f'{at}:{s.symbol}:{s.engine}:{s.side}'.encode()).digest()[:4],'big')
            >= missed*2**32] for at,group in signals.items()}


def run_policy(job):
    name, policy, detailed = job
    stress = policy.get('stress', {})
    original = execution.SLIP, execution.TAKER
    try:
        execution.SLIP *= stress.get('slippage',1.)
        execution.TAKER *= stress.get('commission',1.)
        return run_variant(name,policy,detailed)
    finally:
        execution.SLIP,execution.TAKER = original


def run_variant(name, policy, detailed):
    tape, signals, trail, profile, templates = _CONTEXT
    if 'stress' in policy:
        signals = stressed_signals(signals,policy['stress'])
    if policy.get('engine_order'):
        reordered = order_by_engine_cost(signals, tape)
    else:
        reordered = signals

    def run(template, offers):
        return ResearchCampaign(
            tape, offers, trail, template['start'], template['end'], template['initial'],
            profile=profile, policy=policy, detailed=detailed,
        ).run()

    evaluation = [run(t, reordered) for t in templates['evaluation']]
    funded = [run(t, signals) for t in templates['funded']]
    continuous = run(templates['continuous'], signals)
    summary = initial.stats(evaluation, funded, continuous)
    return name, dict(policy=policy, summary=summary, evaluation=evaluation,
                      funded=funded, continuous=continuous)


def templates_for(start, end, *, pinned=None):
    if pinned is not None:
        return dict(evaluation=pinned['attribution_controls']['sprint_only']['evaluation'],
                    funded=pinned['funded'], continuous=pinned['funded_continuous'])
    months = [archive.epoch(f'{year}-{month:02}-01') for year in range(2023,2027) for month in range(1,13)]
    months = [m for m in months if start<=m<end]
    def template(a, b, phase):
        return dict(start=a, end=b, initial=phase)
    return dict(evaluation=[template(a,min(a+90*DAY,end),'PHASE_1') for a in months[::3]],
                funded=[template(a,b,'FUNDED') for a,b in zip(months,[*months[1:],end])],
                continuous=template(start,end,'FUNDED'))


def save_receipt(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0))


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUT/'refinement-receipt.json.gz')
    parser.add_argument('--policy', action='append', choices=list(POLICIES))
    parser.add_argument('--frozen', type=Path)
    parser.add_argument('--fresh', action='store_true')
    parser.add_argument('--download-fresh', action='store_true')
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--stress', action='store_true')
    parser.add_argument('--scenarios', type=Path)
    parser.add_argument('--details', action='store_true')
    args = parser.parse_args()
    if args.fresh and not args.frozen:
        parser.error('Fresh validation requires a frozen candidate manifest')
    if args.download_fresh and not args.fresh:
        parser.error('--download-fresh requires --fresh')
    ceiling_bytes, cell, saved, profile = pinned_inputs()
    if args.fresh:
        archive.MONTHS = FRESH_MONTHS
        if args.download_fresh:
            archive.main(SYMBOL_UNIVERSE)
    markets, inputs = archive.load_campaign(SYMBOL_UNIVERSE, variable_funding=True)
    tape = Tape(markets, SYMBOL_UNIVERSE)
    start,end = (FRESH_START,FRESH_END) if args.fresh else (START,END)
    raw, trail = raw_lineup(tape.trade, start, end)
    signals = macro_filter(tape.trade, raw, SYMBOL_UNIVERSE)
    if not args.fresh and (inputs!=saved['inputs'] or engine_counts(raw)!=saved['raw_signals']
                           or engine_counts(signals)!=saved['gated_signals']):
        raise ValueError('Pinned input or signal mismatch')
    frozen = json.loads(args.frozen.read_text()) if args.frozen else {}
    chosen = frozen['policies'] if frozen else {name:POLICIES[name] for name in (args.policy or POLICIES)}
    chosen = {CONTROL: {}, **chosen}
    if args.stress:
        if not frozen:
            parser.error('Stress qualification requires a frozen manifest')
        stress_base = (CONTROL, 'F-roll-checked', 'F-roll-eligibility', 'V1-eligibility')
        scenarios = json.loads(args.scenarios.read_text()) if args.scenarios else frozen['stress']
        chosen = {CONTROL: {}, **{f'{name}/{label}': {**chosen[name], 'stress': stress}
                  for name in stress_base for label,stress in scenarios.items()}}
    templates = templates_for(start,end,pinned=None if args.fresh else saved)
    global _CONTEXT
    _CONTEXT = tape, signals, trail, profile, templates
    jobs = [(name,p,args.details or name==CONTROL) for name,p in chosen.items()]
    if args.workers==1:
        results = dict(map(run_policy,jobs))
    else:
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            results = dict(pool.map(run_policy,jobs))
    control = results[CONTROL]
    if not args.fresh:
        if [metrics(c) for c in control['evaluation']] != cell['cases']:
            raise ValueError('Evaluation V1 control mismatch')
        for actual,expected in zip([*control['funded'],control['continuous']],
                                   [*saved['funded'],saved['funded_continuous']]):
            if {k:v for k,v in compact(actual).items() if k not in ('v2_audit','detail')} != expected:
                raise ValueError('Funded V1 control mismatch')
    for name,bundle in results.items():
        bundle['qualification'] = initial.qualification(bundle['summary'],control['summary'])
        print(name, json.dumps(bundle['summary']), flush=True)
    save_receipt(args.output, dict(schema='cell47-refinements/v1', fresh=args.fresh,
                 ceiling_sha256=sha256(ceiling_bytes).hexdigest(), inputs=inputs, profile=profile,
                 results=results, unique_multi_offer_bars=sum(len(s)>1 for s in signals.values())))


if __name__=='__main__':
    main()
