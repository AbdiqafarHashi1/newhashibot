"""Confirm the combined CFT/Bright preset against pinned research receipts."""
import gzip
from hashlib import sha256
import json

from crypto_prop_2step_campaign import CAPITAL, END, START, Tape
from crypto_prop_2step_data import HOUR, load_campaign
from crypto_prop_profiles import account_guard, closed_result, load_profiles, risk_fraction, slot_allows, throttle
from crypto_prop_recovery import OUT as EVALUATION_REFERENCE
from crypto_prop_regime import OUT as FUNDED_REFERENCE
from crypto_prop_ten_coin import (
    ROOT, SYMBOL_UNIVERSE, TenCoinCampaign, compact, engine_counts, evaluation_stats, macro_filter, raw_lineup,
)

OUT = ROOT/'crypto-prop-multi-firm-20261208'


class ProfileCampaign(TenCoinCampaign):
    def __init__(self, *args, profile, internal_guards=True):
        super().__init__(*args)
        self.profile = profile
        self.internal_guards = internal_guards
        self.reduced = False
        self.streak, self.resume_at = 0, 0
        self.partial = {}

    @property
    def month_end_goal(self):
        return self.profile['payout_harvest']['month_end_min']

    @property
    def mid_month_goal(self):
        return self.profile['payout_harvest']['mid_month']

    def payout_floor(self):
        return CAPITAL*(1+self.profile['static_floor_guard']) if self.internal_guards else self.floor

    def risk_fraction(self, equity):
        return risk_fraction(self.profile, self.stage, self.reduced)

    def enter(self, signal, quotes, marks):
        if not slot_allows(self.profile, signal.symbol, self.positions):
            self.counters['profile_slot_rejections'] += 1
        elif self.stage == 'FUNDED' and self.at < self.resume_at:
            self.counters['cooldown_rejections'] += 1
        else:
            super().enter(signal, quotes, marks)

    def observe(self, value, at, peak=True):
        super().observe(value, at, peak)
        if not self.failure:
            self.reduced = throttle(self.profile, self.stage, self.reduced, value, CAPITAL, peak)
            reason = account_guard(self.profile, self.stage, value, CAPITAL, self.day_open)
            if self.internal_guards and reason and (peak or reason != 'DAILY_PROFIT_CAP'):
                if reason == 'STATIC_GUARD' or not self.paused:
                    self.paused = True
                    self.pending_guard = reason

    def exit(self, symbol, reference, when, reason, *, fraction=1.):
        super().exit(symbol, reference, when, reason, fraction=fraction)
        if self.stage != 'FUNDED':
            return
        net = self.partial.pop(symbol, 0.)+self.trades[-1]['net']
        if symbol in self.positions:
            self.partial[symbol] = net
        else:
            self.streak, self.resume_at = closed_result(self.stage, self.streak, self.resume_at, net, when)

    def payout_basis(self, month_end):
        return self.month_net if month_end else self.balance-CAPITAL

    def payout_candidate(self, quotes, field, month_end):
        return self.payout_basis(month_end)

    def payout(self, quotes, field, at, month_end=False):
        pending = getattr(self, 'pending_guard', None)
        if pending:
            self.pending_guard = None
            self.flatten(quotes, field, at, pending)
            self.observe(self.balance, at)
            self.pending_guard = None
            if pending == 'STATIC_GUARD' and not self.failure:
                self.failure, self.failure_at, self.failure_equity = pending, at, self.balance
            self.counters[pending.lower()] += 1
        super().payout(quotes, field, at, month_end)

    def advance(self, quotes, when):
        targets = self.profile['eval_targets']
        if self.stage not in targets or self.liquidation_value(quotes, 'c') < CAPITAL*(1+targets[self.stage])-1e-7:
            return
        self.flatten(quotes, 'c', when, 'PHASE_PASS')
        self.phases.append(dict(stage=self.stage, passed_at=when, ending_balance=self.balance))
        self.stage = 'PHASE_2' if self.stage == 'PHASE_1' and 'PHASE_2' in targets else 'FUNDED'
        self.balance = self.peak = self.day_open = self.last_equity = CAPITAL
        self.month_net, self.ready, self.paused = 0., when+HOUR, False
        self.pending_guard = None
        self.streak, self.resume_at, self.reduced = 0, 0, False


class HistoricalCombination(ProfileCampaign):
    """Reproduce the earlier research thresholds separately from the admin guards."""
    def __init__(self, *args, profile):
        super().__init__(*args, profile=profile, internal_guards=False)


def equivalent_funded(actual, expected):
    keys = ('start', 'end', 'balance', 'equity', 'drawdown', 'failure', 'failure_at',
            'failure_equity', 'payouts', 'months', 'open_positions')
    if any(actual[key] != expected[key] for key in keys):
        raise ValueError('Prior Funded control changed')


def main():
    ref = (EVALUATION_REFERENCE/'receipt.json.gz').read_bytes()
    funded_ref = (FUNDED_REFERENCE/'receipt.json.gz').read_bytes()
    old, controls = (json.loads(gzip.decompress(x)) for x in (ref, funded_ref))
    profile = {key: value for key, value in load_profiles()['CFT_2STEP'].items()
               if key != 'evaluation_ramp'}
    market, inputs = load_campaign(SYMBOL_UNIVERSE, variable_funding=True)
    if inputs != old['inputs'] or inputs != controls['inputs']:
        raise ValueError('Pinned archive manifest mismatch')
    tape = Tape(market, SYMBOL_UNIVERSE)
    raw, trail = raw_lineup(tape.trade)
    orders = macro_filter(tape.trade, raw, SYMBOL_UNIVERSE)
    if engine_counts(raw) != old['raw_signals'] or engine_counts(orders) != old['gated_signals']:
        raise ValueError('Pinned signals changed')

    def campaign(cls):
        def run(case):
            return cls(tape, orders, trail, case['start'], case['end'], case['initial'], profile=profile).run()
        evaluation = [run(case) for case in old['evaluation']]
        funded = [run(case) for case in old['funded']]
        continuous = cls(tape, orders, trail, START, END, 'FUNDED', profile=profile).run()
        return dict(challenge_summary=evaluation_stats(evaluation), evaluation=[compact(x) for x in evaluation],
                    funded=[compact(x) for x in funded], funded_continuous=compact(continuous))

    historical = campaign(HistoricalCombination)
    exact_funded = controls['controls']['without_macro_gate']
    for left, right in zip(historical['funded']+[historical['funded_continuous']],
                           exact_funded['funded']+[exact_funded['funded_continuous']]):
        equivalent_funded(left, right)
    for left, right in zip(historical['evaluation'], old['evaluation']):
        if left['phases'] != right['phases'] or (len(left['phases'])<2 and left['failure_at'] != right['failure_at']):
            raise ValueError('Prior evaluation paths changed')
    selected = campaign(ProfileCampaign)
    receipt = dict(schema='crypto-prop-profile-confirmation/v1',
                   evaluation_reference_sha256=sha256(ref).hexdigest(),
                   funded_reference_sha256=sha256(funded_ref).hexdigest(),
                   inputs=inputs, profile=profile, **selected, historical_combination=historical)
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(
        json.dumps(receipt, separators=(',', ':'), allow_nan=False).encode(), mtime=0))
    for title, result in [('Admin selection', selected), ('Historical thresholds', historical)]:
        print(title, result['challenge_summary'],
              'paid standalone', sum(bool(x['payouts']) for x in result['funded']),
              'continuous', result['funded_continuous']['failure'], len(result['funded_continuous']['payouts']), flush=True)


if __name__ == '__main__':
    main()
