"""Matched CFT replay with an evaluation-only equity ramp."""
from collections import Counter
import gzip
from hashlib import sha256
import json

from crypto_prop_2step_campaign import CAPITAL, Tape
from crypto_prop_2step_data import load_campaign
from crypto_prop_multi_firm_replay import OUT as BASELINE, ProfileCampaign
from crypto_prop_profiles import (
    closed_result, defense_state, evaluation_pnl, evaluation_risk, evaluation_tier,
)
from crypto_prop_ten_coin import (
    ROOT, SYMBOL_UNIVERSE, compact, engine_counts, evaluation_stats, macro_filter, raw_lineup,
)

OUT = ROOT/'crypto-prop-equity-ramp-20261208'


class EvaluationRampCampaign(ProfileCampaign):
    defense_enabled = True
    sprint_enabled = True

    def __init__(self, *args, profile):
        super().__init__(*args, profile=profile)
        self.eval_defense = False
        self.eval_partial = {}

    def update_defense(self, value):
        pnl = evaluation_pnl(value, CAPITAL)
        self.eval_defense = self.defense_enabled and defense_state(pnl,self.eval_defense)
        if not self.eval_defense:
            self.streak, self.resume_at = 0, 0
        return pnl

    def observe(self, value, at, peak=True):
        super().observe(value, at, peak)
        if peak and self.stage != 'FUNDED' and not self.failure:
            self.update_defense(value)

    def risk_fraction(self, equity):
        if self.stage == 'FUNDED':
            return super().risk_fraction(equity)
        pnl = evaluation_pnl(equity,CAPITAL)
        tier = evaluation_tier(pnl)
        if (tier == 'DRAWDOWN_DEFENSE' and not self.defense_enabled
                or tier == 'HOUSE_MONEY_SPRINT' and not self.sprint_enabled):
            return super().risk_fraction(equity)
        return evaluation_risk(self.profile,self.stage,pnl)

    def enter(self, signal, quotes, marks):
        if self.stage == 'FUNDED':
            return super().enter(signal,quotes,marks)
        pnl = self.update_defense(self.equity(marks,'o'))
        if self.at < self.resume_at:
            self.counters['eval_cooldown_rejections'] += 1
            return
        before = len(self.entries)
        super().enter(signal,quotes,marks)
        if len(self.entries) > before:
            self.counters['eval_entry_'+evaluation_tier(pnl).lower()] += 1

    def exit(self, symbol, reference, when, reason, *, fraction=1.):
        super().exit(symbol,reference,when,reason,fraction=fraction)
        if self.stage == 'FUNDED':
            return
        net = self.eval_partial.pop(symbol,0.)+self.trades[-1]['net']
        if symbol in self.positions:
            self.eval_partial[symbol] = net
            return
        previous = self.resume_at
        self.streak,self.resume_at = closed_result(
            self.stage,self.streak,self.resume_at,net,when,defense=self.eval_defense)
        if self.resume_at > previous:
            self.counters['eval_cooldown_starts'] += 1

    def advance(self, quotes, when):
        prior = self.stage
        super().advance(quotes,when)
        if prior != self.stage:
            self.eval_defense = False


class SprintOnly(EvaluationRampCampaign):
    defense_enabled = False


class DefenseOnly(EvaluationRampCampaign):
    sprint_enabled = False


def main():
    baseline_bytes = (BASELINE/'receipt.json.gz').read_bytes()
    baseline = json.loads(gzip.decompress(baseline_bytes))
    profile = json.loads(gzip.decompress((OUT/'receipt.json.gz').read_bytes()))['profile']
    if {key:value for key,value in profile.items() if key != 'evaluation_ramp'} != baseline['profile']:
        raise ValueError('CFT profile differs from control beyond the evaluation ramp')
    sources, inputs = load_campaign(SYMBOL_UNIVERSE, variable_funding=True)
    if inputs != baseline['inputs']:
        raise ValueError('Pinned archive manifest changed')
    tape = Tape(sources, SYMBOL_UNIVERSE)
    raw, trail = raw_lineup(tape.trade)
    signals = macro_filter(tape.trade,raw,SYMBOL_UNIVERSE)
    def case(template, cls):
        return compact(cls(tape,signals,trail,template['start'],template['end'],
                           template['initial'],profile=profile).run())

    control = [case(c,ProfileCampaign) for c in baseline['evaluation']]
    if control != baseline['evaluation']:
        raise ValueError('A/B control does not match 63c2865')
    funded_original = [*baseline['funded'],baseline['funded_continuous']]
    funded = [case(c,EvaluationRampCampaign) for c in funded_original]
    if funded != funded_original:
        raise ValueError('Evaluation ramp changed a standalone or continuous Funded path')
    ramp = [case(c,EvaluationRampCampaign) for c in baseline['evaluation']]
    actions = Counter()
    for account in ramp:
        actions.update({key:value for key,value in account['counters'].items() if key.startswith('eval_')})
    receipt = dict(schema='crypto-prop-evaluation-equity-ramp/v1',
                   baseline_commit='63c2865c3406821f5e07344c2a270295d9241e8c',
                   baseline_receipt_sha256=sha256(baseline_bytes).hexdigest(),
                   inputs=inputs,raw_signals=engine_counts(raw),gated_signals=engine_counts(signals),profile=profile,
                   control_summary=evaluation_stats(control),challenge_summary=evaluation_stats(ramp),
                   evaluation=ramp,funded=funded[:-1],funded_continuous=funded[-1],evaluation_actions=actions)
    receipt['attribution_controls'] = {}
    for key,cls in (('sprint_only',SprintOnly),('defense_only',DefenseOnly)):
        cases = [case(c,cls) for c in baseline['evaluation']]
        receipt['attribution_controls'][key] = dict(challenge_summary=evaluation_stats(cases),evaluation=cases)
        print(key,receipt['attribution_controls'][key]['challenge_summary'],flush=True)
    encoded = json.dumps(receipt,separators=(',',':'),allow_nan=False).encode()
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(encoded,mtime=0))
    print('Control',receipt['control_summary'],flush=True)
    print('Ramp',receipt['challenge_summary'],flush=True)
    print('Ramp activity',actions,flush=True)


if __name__ == '__main__':
    main()
