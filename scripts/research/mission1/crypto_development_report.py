"""Render measured comparisons and preserve all decisions, not just the best arm."""
import gzip
import json
from collections import Counter
from pathlib import Path

ROOT=Path(__file__).resolve().parents[3]
OUT=ROOT/'docs/research/mission1-20261202'
PRIMARY='crypto.launch-trend-pullback-48-1.5-5'
COMBINED='PRIMARY_PLUS_crypto.m1-swing-continuation-4h-v1'


def main():
    x=json.loads((OUT/'crypto-development-summary.json').read_text())
    lines=['# Crypto development comparison — 2 December 2026','',
           'Frozen protocol: `crypto-development-protocol.json`. Retained November1–26 market observations; this is known development data, not independent final qualification. No new market download or parameter sweep. All112 new account cases cash-reconcile.','',
           'Both profiles use fixed1% decision risk and10× available leverage. Standard caps3 positions,3% correlated risk,4% daily/18% peak loss,30% entry margin. Aggressive caps6 positions,6% correlated risk,6% daily/25% peak loss,40% entry margin. These are explicit independent research accounts, not production account-policy parity. Stops and sampled locks can overshoot.','',
           'Costs: taker5bps/side, combined spread/slippage proxy3bps/side base or10bps/side stress, retained actual funding, current volume/notional filters, approximate liquidation scenario. No separate historical bid/ask spread. Symbols are the existing ten launch assets; current universe selection can be survivorship-biased.','',
           '## All $500 next-open comparisons','',
           '| Profile | Lineup | Base % | Stress % | Sampled DD % | Envelope DD % | Decisions | Win % | PF | Avg win $ | Avg loss $ | Hold hours |',
           '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
    for r in x['results']:
        if r['capital']!=500 or r['stress'] or r['timing']!='NEXT_OPEN':continue
        stress=next(q for q in x['results'] if all(q[k]==r[k] for k in ('capital','lineup','timing','profile')) and q['stress'])
        fmt=lambda v:'—' if v is None else f'{v:.2f}'
        lines.append(f"| {r['profile']} | {r['lineup']} | {r['return_pct']:.2f} | {stress['return_pct']:.2f} | {r['close_sampled_drawdown_pct']:.2f} | {r['adverse_ohlc_envelope_dd_pct']:.2f} | {r['closed_decisions']} | {fmt(r['win_rate_pct'])} | {fmt(r['profit_factor'])} | {fmt(r['average_win_money'])} | {fmt(r['average_loss_money'])} | {r['average_hold_minutes']/60:.2f} |")
    lines+=['','## Primary plus continuation: execution and subscription sensitivities','',
            '| Capital | Profile | Entry timing | Base % | Stress % | Base decisions | Base net after $100 fee $ | Stress net after $100 fee $ |',
            '|---:|---|---|---:|---:|---:|---:|---:|']
    for r in x['results']:
        if r['lineup']!=COMBINED or r['stress']:continue
        stress=next(q for q in x['results'] if all(q[k]==r[k] for k in ('capital','lineup','timing','profile')) and q['stress'])
        lines.append(f"| {r['capital']} | {r['profile']} | {r['timing']} | {r['return_pct']:.2f} | {stress['return_pct']:.2f} | {r['closed_decisions']} | {r['net_after_full_100_subscription']:.2f} | {stress['net_after_full_100_subscription']:.2f} |")
    lines+=['','VIP sensitivity is a15-minute delayed native-bar entry, not measured subscriber fills. Better delayed results can arise from different prices/admissions; this does not recommend deliberate delay or establish slippage quality. $100 is a full external fee sensitivity, not deducted collateral.','',
            '## Decisions and diagnosis','',
            '- **Retain primary trend** as the benchmark and **advance primary+continuation** to broader chronological evaluation. At$500 Aggressive, base primary21.43% becomes29.43% with continuation; base sampledDD9.45% becomes9.39%; decisions21→33. The stressed combination27.03% and delayed stress30.70% remain positive. These are measured changes on the same known data/profile, not a future-return forecast.',
            '- **Continuation is a swing challenger**, not Crypto Turbo. New IDs implement actual shared `StrategyDefinition`/`LegacyStrategyResult` contracts but remain disabled/shadow and outside customer publication/execution defaults. Source-level compatibility does not establish production discovery/admission or provider parity.',
            '- **Reject volume ignition** in this form: Standard standalone loses18.73% base and18.76% stress, both directions lose; combination is cost/delay-sensitive and fails the frozen PF gate. Breakout candle+volume alone has not identified durable follow-through. No small threshold retuning in this worker.',
            '- **Keep relative momentum for improvement, not promotion**: Standard standalone3.36% base/2.63% stress, Aggressive3.20%/2.76% stress; long-side cash is negative. Cross-sectional selection has not yet added enough edge versus existing pullback. Do not fit symbol exclusions to this month.',
            '- **Do not infer diversification from more IDs.** All entries in the primary+continuation combination are shorts in this month. More decisions are not independent proof; correlated exposure and one-symbol locks remain material.',
            '- **Adaptive reversal remains a distinct open research question**, but prior public-playbook band/RSI/VWAP tests and coordinated-range tests already failed. Another reversal test needs a different causal mechanism, not duplicated indicators.',
            '- **Monthly consistency is unavailable**: one partial November only. Median complete-month return, profitable-month percentage, worst complete month and sustainable-return claims are unavailable. JSON includes the partial month explicitly with null complete-month aggregates. No independent untouched validation was consumed.',
            '- The combined $500 Standard11.02% leaves-$44.90 after the illustrative$100 fee despite positive trading profit. The stronger Aggressive29.43% leaves+$47.16 base/+$35.14 stress in this one favorable month. This does not qualify small-account subscription economics generally.','',
            '## Reproduce','',
            '1. Restore retained sources only if absent: `python scripts/research/gold-turbo/restore_crypto_validation.py`.',
            '2. `mkdir -p .tmp` then `python scripts/research/gold-turbo/prepare_crypto_validation.py`.',
            '3. `python scripts/research/mission1/crypto_development.py --prepare`.',
            '4. Bundle `scripts/research/mission1/crypto_candidate_signals.ts` with esbuild0.25.12 for Node ESM to `.tmp/mission1-crypto-signals.mjs`, then execute that file.',
            '5. `python scripts/research/mission1/crypto_development.py` and `python scripts/research/mission1/crypto_development_report.py`.',
            '6. Targeted tests: `test_crypto_candidates.ts` bundled for Node test runner; Python discovery in `scripts/research/mission1`; existing `test_crypto_personal_screen.py` because optional account limits changed.','',
            'Full hashes, protocols, every account summary and compressed individual decisions/fills are retained beside this report. Future final holdout Dec3–31 is embargoed and not acquired. Freeze later final portfolio choices before looking at that data.']
    (OUT/'CRYPTO-DEVELOPMENT.md').write_text('\n'.join(lines)+'\n')
    placements=json.loads((ROOT/'docs/research/strategy-recovery-20261127/placements.json').read_text())
    mapping={'CORE':'RETAIN','ALTERNATIVE':'IMPROVE','PAUSED':'RETIRE_FROM_CUSTOMER_OFFER','REBUILD':'REPLACE_ENTRY_HYPOTHESIS'}
    rows=[dict(strategy_id=r['strategy_id'],decision=mapping[r['status']],reason=r['decision'],prior_destination=r['destination'],runtime_changed_by_this_classification=False) for r in placements['rows']]
    (OUT/'strategy-dispositions.json').write_text(json.dumps({'scope':'Evidence classification, not automatic migration/deletion; source catalogue count not a requirement','source':'docs/research/strategy-recovery-20261127/placements.json','counts':dict(Counter(r['decision'] for r in rows)),'strategies':rows},indent=2)+'\n')
    signals=(ROOT/'.tmp/mission1-crypto-signals.json').read_bytes()
    (OUT/'crypto-candidate-signals.json.gz').write_bytes(gzip.compress(signals,mtime=0))
    print('Saved measured report, explicit dispositions and reproducible candidate signals')

if __name__=='__main__':main()
