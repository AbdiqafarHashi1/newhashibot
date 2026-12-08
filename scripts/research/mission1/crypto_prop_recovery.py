"""Matched beta-bucket and dynamic Funded recovery replay."""
from collections import Counter
import gzip
from hashlib import sha256
import json

from crypto_prop_2step_campaign import CAPITAL, END, START, Tape, iso
from crypto_prop_2step_data import MONTHS, epoch, load_campaign
from crypto_prop_ten_coin import (
    OUT as BASELINE, ROOT, SYMBOL_UNIVERSE, TenCoinCampaign, compact,
    engine_counts, evaluation_stats, macro_filter, raw_lineup,
)

OUT = ROOT / 'crypto-prop-recovery-20261208'
MAJORS = frozenset(('BTCUSDT', 'ETHUSDT'))


class RecoveryCampaign(TenCoinCampaign):
    risk = {'PHASE_1': .0135, 'PHASE_2': .0120, 'FUNDED': .0065}
    evaluation_bucket = True
    funded_bucket = False
    closed_balance_payout = True
    funded_recovery = True

    def __init__(self, *args):
        super().__init__(*args)
        self.reduced = False
        self.armed = True
        self.win_streak = 0
        self.partial_net = {}
        self.risk_events = []

    def risk_fraction(self, equity):
        if not self.funded_recovery:
            return super().risk_fraction(equity)
        return .0040 if self.stage == 'FUNDED' and self.reduced else self.risk[self.stage]

    def enter(self, signal, quotes, marks):
        bucket = self.funded_bucket if self.stage == 'FUNDED' else self.evaluation_bucket
        if bucket and signal.symbol not in MAJORS and any(s not in MAJORS for s in self.positions):
            self.counters['beta_bucket_rejections'] += 1
            return
        before = len(self.entries)
        target_risk = self.risk_fraction(self.equity(marks, 'o'))
        super().enter(signal, quotes, marks)
        if len(self.entries) > before:
            self.entries[-1]['risk_target_pct'] = 100*target_risk

    def change_risk(self, reduced, at, reason, equity=None):
        self.reduced = reduced
        self.win_streak = 0
        self.risk_events.append(dict(at=at, reduced=reduced, reason=reason, peak=self.peak, equity=equity))

    def observe(self, value, at, peak=True):
        super().observe(value, at, peak)
        if not self.funded_recovery or self.stage != 'FUNDED' or self.failure:
            return
        if value >= self.peak*.965-1e-7:
            self.armed = True
        if self.reduced:
            if value >= self.peak*.985-1e-7:
                self.change_risk(False, at, 'EQUITY_RECOVERY', value)
        elif self.armed and value < self.peak*.965-1e-7:
            self.armed = False
            self.change_risk(True, at, 'DRAWDOWN', value)

    def exit(self, symbol, reference, when, reason, *, fraction=1.):
        super().exit(symbol, reference, when, reason, fraction=fraction)
        if not self.funded_recovery or self.stage != 'FUNDED':
            return
        net = self.partial_net.pop(symbol, 0.) + self.trades[-1]['net']
        if symbol in self.positions:
            self.partial_net[symbol] = net
        elif self.reduced:
            self.win_streak = self.win_streak+1 if net > 1e-7 else 0
            if self.win_streak == 2:
                self.armed = False
                self.change_risk(False, when, 'TWO_CLOSED_WINS')

    def payout_basis(self, month_end):
        if self.closed_balance_payout and not month_end:
            return self.balance-CAPITAL
        return super().payout_basis(month_end)

    def payout_candidate(self, quotes, field, month_end):
        if self.closed_balance_payout and not month_end:
            return self.payout_basis(month_end)
        return super().payout_candidate(quotes, field, month_end)

    def run(self):
        result = super().run()
        result['risk_events'] = self.risk_events
        return result


class LowerRiskWithoutBucket(RecoveryCampaign):
    evaluation_bucket = False


class RecoveryWithLegacyPayout(RecoveryCampaign):
    closed_balance_payout = False


class FundedBetaBucket(RecoveryCampaign):
    funded_bucket = True


class RecoveryEvaluationWithLegacyFunded(RecoveryWithLegacyPayout):
    funded_recovery = False


def risk_usage(entries):
    counts = Counter()
    by_month = {}
    for fill in entries:
        if fill['stage'] == 'FUNDED':
            size = f"{fill.get('risk_target_pct', fill['risk_pct']):.2f}"
            counts[size] += 1
            by_month.setdefault(iso(fill['at'])[:7], Counter())[size] += 1
    return dict(entries=counts, by_month=by_month)


def main():
    prior_raw = (BASELINE / 'receipt.json.gz').read_bytes()
    prior = json.loads(gzip.decompress(prior_raw))
    legacy_ledgers = json.loads(gzip.decompress((BASELINE / 'funded-ledger.json.gz').read_bytes()))
    sources, inputs = load_campaign(SYMBOL_UNIVERSE, variable_funding=True)
    if inputs != prior['inputs']:
        raise ValueError('Baseline inputs no longer match e4a127b')
    tape = Tape(sources, SYMBOL_UNIVERSE)
    raw, trail = raw_lineup(tape.trade)
    gated = macro_filter(tape.trade, raw, SYMBOL_UNIVERSE)
    if engine_counts(raw) != prior['raw_signals'] or engine_counts(gated) != prior['gated_signals']:
        raise ValueError('Baseline entry signals changed')
    months = [epoch(month+'-01') for month in MONTHS if month >= '2025-01']
    starts = [case['start'] for case in prior['evaluation']]
    if starts != months[:20] or [case['start'] for case in prior['funded']] != months:
        raise ValueError('Baseline cohort starts changed')

    def run(a, b, stage, cls=RecoveryCampaign):
        return cls(tape, gated, trail, a, b, stage).run()

    def evaluate(cls):
        return [run(a, END, 'PHASE_1', cls) for a in starts]

    def fund(cls):
        return [run(a, b, 'FUNDED', cls) for a, b in zip(months, months[1:]+[END])]

    def continuous(cls):
        return run(START, END, 'FUNDED', cls)

    evaluation, funded, since_start = evaluate(RecoveryCampaign), fund(RecoveryCampaign), continuous(RecoveryCampaign)
    def summarize(cases):
        return dict(challenge_summary=evaluation_stats(cases), evaluation=[compact(x) for x in cases])

    legacy_payout_continuous = continuous(RecoveryWithLegacyPayout)
    bucket_continuous = continuous(FundedBetaBucket)
    controls = dict(
        sizing_only=summarize(evaluate(LowerRiskWithoutBucket)),
        evaluation_with_legacy_funded=summarize(evaluate(RecoveryEvaluationWithLegacyFunded)),
        recovery_with_legacy_payout=dict(
            funded=[compact(x) for x in fund(RecoveryWithLegacyPayout)],
            funded_continuous=compact(legacy_payout_continuous),
        ),
        funded_bucket=dict(funded_continuous=compact(bucket_continuous)),
    )
    result = dict(
        schema='crypto-prop-beta-and-recovery/v1',
        prior_commit='e4a127b4f8bacf7edace3a655fe90f6ef79b20fc',
        prior_receipt_sha256=sha256(prior_raw).hexdigest(),
        inputs=inputs, raw_signals=engine_counts(raw), gated_signals=engine_counts(gated),
        **summarize(evaluation), funded=[compact(x) for x in funded],
        funded_continuous=compact(since_start), controls=controls,
        continuous_risk=dict(prior=risk_usage(legacy_ledgers[-1]['entries']),
                             upgraded=risk_usage(since_start['entries'])),
    )
    for name, data in (
        ('receipt', result),
        ('challenge-ledger', [{k:x[k] for k in ('entries', 'trades')} for x in evaluation]),
        ('funded-ledger', [{k:x[k] for k in ('entries', 'trades')} for x in [*funded, since_start]]),
    ):
        encoded = json.dumps(data, separators=(',', ':'), allow_nan=False).encode()
        (OUT / f'{name}.json.gz').write_bytes(gzip.compress(encoded, mtime=0))

    print('Challenge', result['challenge_summary'], flush=True)
    print('Funded', sum(len(x['payouts']) for x in funded), since_start['failure'],
          len(since_start['payouts']), flush=True)
    print('Continuous risk', result['continuous_risk']['prior']['entries'],
          result['continuous_risk']['upgraded']['entries'], flush=True)


if __name__ == '__main__':
    main()
