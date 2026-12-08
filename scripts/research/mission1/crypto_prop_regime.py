"""Replay the BTC expansion gate, cash exits and closed-loss cooldown."""
from collections import Counter
import gzip
from hashlib import sha256
import json
from statistics import mean

from crypto_prop_2step_campaign import END, START, Tape, iso
from crypto_prop_2step_data import HOUR, MONTHS, epoch, load_campaign
from crypto_prop_2step_signals import DAY, aggregate
from crypto_prop_idea import atr
from crypto_prop_iteration4 import adx
from crypto_prop_recovery import OUT as REFERENCE, RecoveryCampaign, risk_usage
from crypto_prop_ten_coin import (
    ROOT, SYMBOL_UNIVERSE, compact, engine_counts, evaluation_stats, macro_filter, raw_lineup,
)

OUT = ROOT / 'crypto-prop-regime-20261208'


class BtcRegime:
    def __init__(self, rows):
        daily = aggregate(rows, 24)
        h4 = aggregate(rows, 4)
        self.adx = {bar['t']+DAY: value for bar, value in zip(daily, adx(daily, 14))}
        widths = atr(h4, 14)
        self.expansion = {}
        for i in range(29, len(h4)):
            window = widths[i-29:i+1]
            if all(value is not None for value in window):
                self.expansion[h4[i]['t']+4*HOUR] = (widths[i], mean(window))

    def values(self, at):
        daily = self.adx.get(at//DAY*DAY)
        width, average = self.expansion.get(at//(4*HOUR)*(4*HOUR), (None, None))
        return daily, width, average

    def allows(self, at):
        daily, width, average = self.values(at)
        return daily is not None and daily >= 20 and width is not None and width > average


class RegimeCampaign(RecoveryCampaign):
    risk = {'PHASE_1': .015, 'PHASE_2': .0135, 'FUNDED': .0055}
    month_end_goal = .020
    funded_bucket = True
    funded_recovery = False
    macro_gate = True
    flatten_in_chop = True
    loss_pause = True

    def __init__(self, *args, regime):
        super().__init__(*args)
        self.regime = regime
        self.loss_streak = 0
        self.resume_at = self.start
        self.cooldowns = []

    def risk_fraction(self, equity):
        return .0025 if self.stage == 'FUNDED' and self.reduced else self.risk[self.stage]

    def observe(self, value, at, peak=True):
        super().observe(value, at, peak)
        if self.stage != 'FUNDED' or self.failure:
            return
        if not self.reduced and value < 24100:
            self.change_risk(True, at, 'EQUITY_BELOW_24100', value)
        elif self.reduced and peak and value > 24600:
            self.change_risk(False, at, 'EQUITY_ABOVE_24600', value)

    def opening_stops(self, quotes):
        super().opening_stops(quotes)
        if self.positions and self.macro_gate and self.flatten_in_chop and not self.regime.allows(self.at):
            self.counters['regime_flatten_positions'] += len(self.positions)
            self.flatten(quotes, 'o', self.at, 'REGIME_CASH_EXIT')

    def enter(self, signal, quotes, marks):
        if self.macro_gate and not self.regime.allows(self.at):
            self.counters['macro_gate_rejections'] += 1
            return
        if self.loss_pause and self.at < self.resume_at:
            self.counters['cooldown_rejections'] += 1
            return
        super().enter(signal, quotes, marks)

    def exit(self, symbol, reference, when, reason, *, fraction=1.):
        super().exit(symbol, reference, when, reason, fraction=fraction)
        if not self.loss_pause:
            return
        net = self.partial_net.pop(symbol, 0.) + self.trades[-1]['net']
        if symbol in self.positions:
            self.partial_net[symbol] = net
            return
        self.loss_streak = self.loss_streak+1 if net < -1e-7 else 0
        if self.loss_streak == 3:
            self.resume_at = when+48*HOUR
            self.cooldowns.append(dict(stage=self.stage, at=when, resume_at=self.resume_at))
            self.loss_streak = 0

    def advance(self, quotes, when):
        previous = self.stage
        super().advance(quotes, when)
        if previous != self.stage:
            self.loss_streak = 0
            self.resume_at = when

    def run(self):
        result = super().run()
        result['cooldowns'] = self.cooldowns
        return result


class EntryGateOnly(RegimeCampaign):
    flatten_in_chop = False


class WithoutMacroGate(RegimeCampaign):
    macro_gate = False


class WithoutLossPause(RegimeCampaign):
    loss_pause = False


class WithoutMacroOrPause(WithoutMacroGate):
    loss_pause = False


class BaselineBreachTiming(RecoveryCampaign):
    def observe(self, value, at, peak=True):
        super().observe(value, at, peak)
        if self.failure:
            self.failure_hour = self.at


def baseline_breaches(prior, tape, offers, trail, regime):
    audit = []
    cases = [*prior['evaluation'], prior['funded_continuous']]
    for case in cases:
        if case['failure'] != 'STATIC_LOSS' or (case['initial'] == 'PHASE_1' and case['stage'] != 'PHASE_1'):
            continue
        when = case['failure_at']
        original = BaselineBreachTiming(tape, offers, trail, case['start'], case['end'], case['initial'])
        picked = original.run()
        if any(picked[key] != case[key] for key in ('failure_at', 'failure_equity', 'stage')):
            raise ValueError('Saved static breach does not reproduce')
        active_hour = original.failure_hour
        daily, width, average = regime.values(active_hour)
        audit.append(dict(start=case['start'], fail=when, active_hour=active_hour, stage=case['stage'],
                          daily_adx=daily, h4_atr=width, h4_atr_sma=average,
                          gate_allowed=regime.allows(active_hour)))
    return audit


def main():
    prior_raw = (REFERENCE / 'receipt.json.gz').read_bytes()
    prior = json.loads(gzip.decompress(prior_raw))
    sources, inputs = load_campaign(SYMBOL_UNIVERSE, variable_funding=True)
    if inputs != prior['inputs']:
        raise ValueError('Original archive manifest changed')
    tape = Tape(sources, SYMBOL_UNIVERSE)
    raw, trail = raw_lineup(tape.trade)
    gated = macro_filter(tape.trade, raw, SYMBOL_UNIVERSE)
    if engine_counts(raw) != prior['raw_signals'] or engine_counts(gated) != prior['gated_signals']:
        raise ValueError('Original C1/C2/C6 signal counts changed')
    regime = BtcRegime(list(tape.trade['BTCUSDT'].values()))
    months = [epoch(month+'-01') for month in MONTHS if month >= '2025-01']
    starts = [x['start'] for x in prior['evaluation']]
    if starts != months[:20] or [x['start'] for x in prior['funded']] != months:
        raise ValueError('Original start dates changed')

    def all_paths(cls):
        def run(a, b, stage):
            return cls(tape, gated, trail, a, b, stage, regime=regime).run()

        challengers = [run(a, END, 'PHASE_1') for a in starts]
        months_funded = [run(a, b, 'FUNDED') for a, b in zip(months, months[1:]+[END])]
        return challengers, months_funded, run(START, END, 'FUNDED')

    def summarize(paths):
        evaluation, funded, continuous = paths
        return dict(challenge_summary=evaluation_stats(evaluation), evaluation=[compact(x) for x in evaluation],
                    funded=[compact(x) for x in funded], funded_continuous=compact(continuous))

    main_paths = all_paths(RegimeCampaign)
    evaluation, funded, continuous = main_paths
    hourly_regimes = {}
    for at in range(START, END, HOUR):
        month = hourly_regimes.setdefault(iso(at)[:7], Counter())
        month['hours'] += 1
        month['permitted'] += int(regime.allows(at))

    result = dict(schema='crypto-prop-btc-regime-cooldown/v1',
                  prior_commit='f7b7b400923a9c4c9a1d87a10aa20d5f3d5aa0a1',
                  prior_receipt_sha256=sha256(prior_raw).hexdigest(), inputs=inputs,
                  raw_signals=engine_counts(raw), gated_signals=engine_counts(gated),
                  macro_signals=engine_counts({at: orders for at, orders in gated.items() if regime.allows(at)}),
                  baseline_static_breaches=baseline_breaches(prior, tape, gated, trail, regime), hourly_regimes=hourly_regimes,
                  risk_usage=risk_usage(continuous['entries']),
                  **summarize(main_paths),
                  controls=dict(entry_gate_only=summarize(all_paths(EntryGateOnly)),
                                without_macro_gate=summarize(all_paths(WithoutMacroGate)),
                                without_loss_pause=summarize(all_paths(WithoutLossPause)),
                                without_macro_or_pause=summarize(all_paths(WithoutMacroOrPause))))
    for name, data in (
        ('receipt', result),
        ('challenge-ledger', [{key: x[key] for key in ('entries', 'trades')} for x in evaluation]),
        ('funded-ledger', [{key: x[key] for key in ('entries', 'trades')} for x in [*funded, continuous]]),
    ):
        payload = json.dumps(data, separators=(',', ':'), allow_nan=False).encode()
        (OUT / f'{name}.json.gz').write_bytes(gzip.compress(payload, mtime=0))
    print('Macro signals', result['macro_signals'], flush=True)
    print('Challenge', result['challenge_summary'], flush=True)
    print('Funded', sum(len(x['payouts']) for x in funded), continuous['failure'],
          len(continuous['payouts']), flush=True)


if __name__ == '__main__':
    main()
