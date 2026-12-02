# Crypto development comparison — 2 December 2026

Frozen protocol: `crypto-development-protocol.json`. Retained November1–26 market observations; this is known development data, not independent final qualification. No new market download or parameter sweep. All112 new account cases cash-reconcile.

Both profiles use fixed1% decision risk and10× available leverage. Standard caps3 positions,3% correlated risk,4% daily/18% peak loss,30% entry margin. Aggressive caps6 positions,6% correlated risk,6% daily/25% peak loss,40% entry margin. These are explicit independent research accounts, not production account-policy parity. Stops and sampled locks can overshoot.

Costs: taker5bps/side, combined spread/slippage proxy3bps/side base or10bps/side stress, retained actual funding, current volume/notional filters, approximate liquidation scenario. No separate historical bid/ask spread. Symbols are the existing ten launch assets; current universe selection can be survivorship-biased.

## All $500 next-open comparisons

| Profile | Lineup | Base % | Stress % | Sampled DD % | Envelope DD % | Decisions | Win % | PF | Avg win $ | Avg loss $ | Hold hours |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| STANDARD_RESEARCH | crypto.launch-trend-pullback-48-1.5-5 | 8.39 | 7.74 | 6.87 | 6.96 | 11 | 27.27 | 2.54 | 23.04 | -3.40 | 95.84 |
| AGGRESSIVE_RESEARCH | crypto.launch-trend-pullback-48-1.5-5 | 21.43 | 19.57 | 9.45 | 9.62 | 21 | 47.62 | 3.80 | 14.54 | -3.47 | 95.15 |
| STANDARD_RESEARCH | crypto.m1-volume-ignition-15m-v1 | -18.73 | -18.76 | 18.73 | 18.73 | 56 | 28.57 | 0.41 | 4.14 | -4.00 | 2.37 |
| AGGRESSIVE_RESEARCH | crypto.m1-volume-ignition-15m-v1 | -25.56 | -25.19 | 25.56 | 25.57 | 80 | 25.00 | 0.42 | 4.58 | -3.66 | 2.16 |
| STANDARD_RESEARCH | crypto.m1-relative-momentum-4h-v1 | 3.36 | 2.63 | 8.85 | 9.10 | 20 | 45.00 | 1.33 | 7.59 | -4.68 | 62.09 |
| AGGRESSIVE_RESEARCH | crypto.m1-relative-momentum-4h-v1 | 3.20 | 2.76 | 11.78 | 12.08 | 26 | 38.46 | 1.22 | 8.73 | -4.45 | 56.65 |
| STANDARD_RESEARCH | crypto.m1-swing-continuation-4h-v1 | 2.65 | 2.01 | 7.57 | 7.68 | 16 | 50.00 | 1.33 | 6.72 | -5.06 | 72.40 |
| AGGRESSIVE_RESEARCH | crypto.m1-swing-continuation-4h-v1 | 12.18 | 11.15 | 10.54 | 10.65 | 29 | 51.72 | 1.79 | 9.19 | -5.50 | 72.75 |
| STANDARD_RESEARCH | PRIMARY_PLUS_crypto.m1-volume-ignition-15m-v1 | 12.12 | -18.45 | 17.91 | 18.14 | 131 | 37.40 | 1.17 | 8.54 | -4.36 | 8.25 |
| AGGRESSIVE_RESEARCH | PRIMARY_PLUS_crypto.m1-volume-ignition-15m-v1 | -0.32 | -9.12 | 25.38 | 25.38 | 135 | 31.11 | 1.00 | 9.34 | -4.23 | 12.25 |
| STANDARD_RESEARCH | PRIMARY_PLUS_crypto.m1-relative-momentum-4h-v1 | 7.33 | 5.61 | 10.38 | 10.51 | 18 | 33.33 | 1.69 | 14.95 | -4.42 | 87.47 |
| AGGRESSIVE_RESEARCH | PRIMARY_PLUS_crypto.m1-relative-momentum-4h-v1 | 23.74 | 21.28 | 9.23 | 9.52 | 35 | 42.86 | 2.45 | 13.38 | -4.10 | 76.23 |
| STANDARD_RESEARCH | PRIMARY_PLUS_crypto.m1-swing-continuation-4h-v1 | 11.02 | 9.68 | 6.87 | 6.96 | 17 | 41.18 | 2.28 | 14.03 | -4.31 | 90.85 |
| AGGRESSIVE_RESEARCH | PRIMARY_PLUS_crypto.m1-swing-continuation-4h-v1 | 29.43 | 27.03 | 9.39 | 9.56 | 33 | 51.52 | 2.90 | 13.21 | -4.84 | 89.47 |

## Primary plus continuation: execution and subscription sensitivities

| Capital | Profile | Entry timing | Base % | Stress % | Base decisions | Base net after $100 fee $ | Stress net after $100 fee $ |
|---:|---|---|---:|---:|---:|---:|---:|
| 500 | STANDARD_RESEARCH | NEXT_OPEN | 11.02 | 9.68 | 17 | -44.90 | -51.60 |
| 500 | STANDARD_RESEARCH | VIP_15MIN_DELAY | 10.91 | 9.49 | 17 | -45.47 | -52.54 |
| 500 | AGGRESSIVE_RESEARCH | NEXT_OPEN | 29.43 | 27.03 | 33 | 47.16 | 35.14 |
| 500 | AGGRESSIVE_RESEARCH | VIP_15MIN_DELAY | 33.93 | 30.70 | 32 | 69.67 | 53.50 |
| 1000 | STANDARD_RESEARCH | NEXT_OPEN | 10.96 | 9.82 | 17 | 9.60 | -1.82 |
| 1000 | STANDARD_RESEARCH | VIP_15MIN_DELAY | 10.65 | 9.71 | 17 | 6.48 | -2.92 |
| 1000 | AGGRESSIVE_RESEARCH | NEXT_OPEN | 30.67 | 28.45 | 33 | 206.68 | 184.55 |
| 1000 | AGGRESSIVE_RESEARCH | VIP_15MIN_DELAY | 34.63 | 32.01 | 32 | 246.33 | 220.11 |

VIP sensitivity is a15-minute delayed native-bar entry, not measured subscriber fills. Better delayed results can arise from different prices/admissions; this does not recommend deliberate delay or establish slippage quality. $100 is a full external fee sensitivity, not deducted collateral.

## Decisions and diagnosis

- **Retain primary trend** as the benchmark and **advance primary+continuation** to broader chronological evaluation. At$500 Aggressive, base primary21.43% becomes29.43% with continuation; base sampledDD9.45% becomes9.39%; decisions21→33. The stressed combination27.03% and delayed stress30.70% remain positive. These are measured changes on the same known data/profile, not a future-return forecast.
- **Continuation is a swing challenger**, not Crypto Turbo. New IDs implement actual shared `StrategyDefinition`/`LegacyStrategyResult` contracts but remain disabled/shadow and outside customer publication/execution defaults. Source-level compatibility does not establish production discovery/admission or provider parity.
- **Reject volume ignition** in this form: Standard standalone loses18.73% base and18.76% stress, both directions lose; combination is cost/delay-sensitive and fails the frozen PF gate. Breakout candle+volume alone has not identified durable follow-through. No small threshold retuning in this worker.
- **Keep relative momentum for improvement, not promotion**: Standard standalone3.36% base/2.63% stress, Aggressive3.20%/2.76% stress; long-side cash is negative. Cross-sectional selection has not yet added enough edge versus existing pullback. Do not fit symbol exclusions to this month.
- **Do not infer diversification from more IDs.** All entries in the primary+continuation combination are shorts in this month. More decisions are not independent proof; correlated exposure and one-symbol locks remain material.
- **Adaptive reversal remains a distinct open research question**, but prior public-playbook band/RSI/VWAP tests and coordinated-range tests already failed. Another reversal test needs a different causal mechanism, not duplicated indicators.
- **Monthly consistency is unavailable**: one partial November only. Median complete-month return, profitable-month percentage, worst complete month and sustainable-return claims are unavailable. JSON includes the partial month explicitly with null complete-month aggregates. No independent untouched validation was consumed.
- The combined $500 Standard11.02% leaves-$44.90 after the illustrative$100 fee despite positive trading profit. The stronger Aggressive29.43% leaves+$47.16 base/+$35.14 stress in this one favorable month. This does not qualify small-account subscription economics generally.

## Reproduce

1. Restore retained sources only if absent: `python scripts/research/gold-turbo/restore_crypto_validation.py`.
2. `mkdir -p .tmp` then `python scripts/research/gold-turbo/prepare_crypto_validation.py`.
3. `python scripts/research/mission1/crypto_development.py --prepare`.
4. Bundle `scripts/research/mission1/crypto_candidate_signals.ts` with esbuild0.25.12 for Node ESM to `.tmp/mission1-crypto-signals.mjs`, then execute that file.
5. `python scripts/research/mission1/crypto_development.py` and `python scripts/research/mission1/crypto_development_report.py`.
6. Targeted tests: `test_crypto_candidates.ts` bundled for Node test runner; Python discovery in `scripts/research/mission1`; existing `test_crypto_personal_screen.py` because optional account limits changed.

Full hashes, protocols, every account summary and compressed individual decisions/fills are retained beside this report. Future final holdout Dec3–31 is embargoed and not acquired. Freeze later final portfolio choices before looking at that data.
