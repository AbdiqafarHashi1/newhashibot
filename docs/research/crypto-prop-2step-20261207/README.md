# Crypto Prop 2-Step research handoff

Status as of December 7, 2026. The workspace is prepared from main immediately after merged PR #281. The owner’s baseline review and campaign configuration are pending. The Forex/Gold research is frozen in draft PR #282 at `27a63c3867482585c4249f9721922fc52b24266d`.

## Owner-specified benchmark

| Parameter | Value |
| --- | --- |
| Starting balance | $25,000 |
| Phase 1 profit objective | 8%, or $2,000 on a $25,000 reference |
| Phase 2 profit objective | 5%, or $1,250 on a $25,000 reference |
| Daily loss limit | 5% |
| Maximum loss | 10% static, a $22,500 floor on the $25,000 reference |
| Strategy timeframes | 1H and 4H |
| Market hours | 24/7 |
| Execution costs | Stressed taker fees and slippage. Numerical assumptions await the campaign configuration. |

This table records the requested research profile. The campaign configuration still needs to specify the daily loss reference and reset clock, evaluation time and trade-day rules, transition/reset mechanics, venue, symbol universe, dates, signal parameters, risk sizing, and numerical fees and slippage. Funding treatment and Funded payout terms are also pending where applicable.

## Existing evidence

- [E/G native-bracket protocol, replay and receipt links](../crypto-prop-native-bracket-20261205/RESULTS.md)
- [Scheduled paper worker and venue evidence](../../../v2/deploy/bybit-prop.md)
- [Replay policy entry point](../../../scripts/research/mission1/crypto_prop_native_policy.py) and [paper worker](../../../scripts/research/mission1/crypto_prop_paper_worker.py)
- [Experiment registry](../EXPERIMENT-REGISTRY.md)

## Resume from this checkpoint

Once the owner sends the baseline review and configuration, pin the exact baseline version and parameters before producing the comparator. Check the registry and existing verified inputs for data reuse. Freeze the venue, symbols, dates, costs, and phase-accounting rules before running matched 1H/4H comparisons. Carry the Phase 1 result through a separate Verification state, and report sequential passes, days per stage, drawdown, rule failures and execution-cost attribution. Keep Funded reward reporting conditional on supplied eligibility and payment terms.

Workspace preparation produced no backtests or new provider activity.
