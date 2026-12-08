# BTC volatility gate and 48-hour cooldown

The full request passed **0/20** Challenges compared with **10/20** in f7b7b40. Standalone monthly payouts went from 8 to 1. The continuous account breached without a payout on 2026-11-05.

[Protocol](PROTOCOL.md) · [Receipt and controls](receipt.json.gz) · [Challenge fills](challenge-ledger.json.gz) · [Funded fills](funded-ledger.json.gz) · [Prior replay](../crypto-prop-recovery-20261208/RESULTS.md)

All 790 input digests, pre-macro signal counts, and evaluation and Funded boundaries match f7b7b40.

## Full replay versus f7b7b40

| Metric | f7b7b40 | Full upgrade |
|---|---:|---:|
| Phase 1 passes | 15/20 | 6/20 |
| Full passes | 10/20 | 0/20 |
| Median Phase 1 | 14.75 days | 86.38 days |
| Median full pass | 49.85 days | — |
| Pre-pass daily breaches | 1 | 0 |
| Pre-pass static breaches | 9 | 20 |
| Open evaluations at end of tape | 0 | 0 |
| Worst marked evaluation drawdown | 14.18% | 17.13% |
| Challenge-origin payouts | 14 | 0 |
| Challenge-origin modeled cash at 80% / 90% | $13,413.17 / $15,089.81 | $0.00 / $0.00 |
| Post-pass Funded breaches | 6/10 | No passing accounts |
| Standalone months with modeled payouts | 8/23 | 1/23 |
| Standalone modeled cash at 80% / 90% | $7,593.30 / $8,542.46 | $811.70 / $913.16 |
| Average standalone booked return | +0.17% | -0.65% |
| Standalone breaches | 1 | 0 |
| Continuous outcome | Static Loss · 2025-06-08 | Static Loss · 2026-11-05 |
| Continuous ending or breach equity | $22,491.83 | $22,492.77 |
| Continuous peak drawdown | 12.26% | 11.00% |
| Continuous modeled cash at 80% / 90% | $0.00 / $0.00 | $0.00 / $0.00 |

The macro gate was open on 31.6% of observed hours and admitted 1,254 of 3,462 E-gated signals before portfolio checks. The full replay booked 342 forced regime exits across its 44 overlapping paths.

## Matched controls

| Configuration | Full passes | Median full pass | Paid standalone months | Continuous status | Continuous cash at 80% / 90% |
|---|---:|---:|---:|---|---:|
| f7b7b40 | 10/20 | 49.85 days | 8/23 | Static Loss · 2025-06-08 | $0.00 / $0.00 |
| Full upgrade | 0/20 | — | 1/23 | Static Loss · 2026-11-05 | $0.00 / $0.00 |
| Macro entry gate only, with cooldown | 6/20 | 78.23 days | 2/23 | Survived 23 months | $0.00 / $0.00 |
| No macro gate, with cooldown | 7/20 | 38.58 days | 8/23 | Survived 23 months | $1,849.13 / $2,080.27 |
| Macro gate and cash exits, no cooldown | 1/20 | 70.88 days | 1/23 | Static Loss · 2026-05-29 | $0.00 / $0.00 |
| Neither macro gate nor cooldown | 9/20 | 39.08 days | 8/23 | Survived 23 months | $491.90 / $553.38 |

The no-macro cooldown control produced modeled cash for all seven passing cohorts, with no post-pass breaches. Its continuous account bottomed at $23,021.32 and finished at $23,173.40 after withdrawals. Removing the cooldown with the macro gate still disabled raised passes from seven to nine, while reducing continuous payouts from three to one.

### Continuous withdrawals in the no-gate cooldown control

| Booked UTC month | Trigger | UTC event | Modeled cash 80% / 90% |
|---|---|---|---:|
| 2025-02 | 4% closed balance | 2025-02-28 03:00 | $883.67 / $994.13 |
| 2025-07 | Month-end profit | 2025-08-01 00:00 | $440.28 / $495.31 |
| 2026-11 | Month-end profit | 2026-12-01 00:00 | $525.18 / $590.83 |

## Audit of the old static breaches

The baseline replay reproduced the failure timestamps and equity values. Indicator values below were known at the opening of each observed failure hour.

| Account | Failure UTC | BTC Daily ADX | 4H ATR / SMA(30) | Proposed gate |
|---|---|---:|---:|---|
| Phase 1 · 2025-03-01 | 2025-04-17 20:00 | 13.82 | 1166.43 / 1374.82 | Closed |
| Phase 1 · 2025-04-01 | 2025-06-03 02:00 | 21.92 | 1107.33 / 1203.60 | Closed |
| Phase 1 · 2025-05-01 | 2025-06-17 08:00 | 16.39 | 1183.22 / 1102.08 | Closed |
| Phase 1 · 2025-06-01 | 2025-06-20 13:00 | 15.12 | 1042.42 / 1125.01 | Closed |
| Continuous Funded | 2025-06-08 20:00 | 19.80 | 872.98 / 1051.32 | Closed |

The old breaches clustered in April–June 2025 and all fell on gate-closed hours. The broad gate also removed profitable opportunities and the forced cash exits worsened the matched entry-only replay. The month-level coverage table gives a continuous measure of qualifying hours.

## All 23 Funded months

Booked returns include trading fees and funding and exclude withdrawal debits. Continuous cells end at the corresponding breach. Coverage uses all observed UTC hours.

| UTC month | Gate open | Old standalone booked | New standalone booked | Old standalone cash 80% / 90% | New standalone cash 80% / 90% | Old continuous booked | New continuous booked |
|---|---:|---:|---:|---:|---:|---:|---:|
| 2025-01 | 2.2% | -3.38% | -0.03% | — | — | -3.38% | -0.03% |
| 2025-02 | 35.1% | +4.54% | +0.69% | $908.91 / $1,022.52 | — | +1.58% | +0.19% |
| 2025-03 | 38.7% | -3.16% | -2.33% | — | — | -2.28% | -2.31% |
| 2025-04 | 12.2% | -3.17% | -1.47% | — | — | -1.69% | -1.44% |
| 2025-05 | 54.3% | -3.86% | +1.36% | — | — | -2.28% | +0.60% |
| 2025-06 | 0.0% | -9.54% | +0.00% | — | — | -1.63% | +0.00% |
| 2025-07 | 32.3% | +5.10% | -0.18% | $1,020.43 / $1,147.98 | — | — | -0.08% |
| 2025-08 | 10.8% | -0.73% | +1.13% | — | — | — | +0.50% |
| 2025-09 | 0.0% | +0.24% | +0.00% | — | — | — | +0.00% |
| 2025-10 | 52.2% | +4.18% | -1.43% | $835.98 / $940.47 | — | — | -1.60% |
| 2025-11 | 40.6% | +5.44% | +0.98% | $1,087.92 / $1,223.91 | — | — | +0.28% |
| 2025-12 | 41.4% | -3.96% | -2.56% | — | — | — | -1.16% |
| 2026-01 | 50.0% | +0.76% | -2.65% | — | — | — | -0.16% |
| 2026-02 | 45.2% | +5.50% | +1.61% | $1,100.06 / $1,237.57 | — | — | +0.31% |
| 2026-03 | 37.1% | +4.44% | -3.99% | $887.75 / $998.72 | — | — | -1.74% |
| 2026-04 | 10.6% | -0.20% | -0.01% | — | — | — | -0.00% |
| 2026-05 | 44.6% | -1.83% | -3.86% | — | — | — | -1.53% |
| 2026-06 | 42.2% | +4.42% | +4.06% | $884.41 / $994.96 | $811.70 / $913.16 | — | +1.67% |
| 2026-07 | 34.4% | -0.01% | -2.93% | — | — | — | -1.25% |
| 2026-08 | 11.8% | +1.33% | -0.00% | — | — | — | -0.00% |
| 2026-09 | 53.3% | -2.28% | -3.25% | — | — | — | -1.44% |
| 2026-10 | 31.7% | -4.21% | -1.46% | — | — | — | -0.60% |
| 2026-11 | 46.7% | +4.34% | +1.33% | $867.84 / $976.32 | — | — | -0.00% |

## Evaluation starts

| Start UTC | f7b7b40 outcome | Full upgrade outcome |
|---|---|---|
| 2025-01-01 | Phase 2 Static Loss · 2025-02-21 | Phase 1 Static Loss · 2025-05-01 |
| 2025-02-01 | Phase 2 Static Loss · 2025-02-18 | Phase 1 Static Loss · 2025-05-07 |
| 2025-03-01 | Phase 1 Static Loss · 2025-04-17 | Phase 1 Static Loss · 2025-04-26 |
| 2025-04-01 | Phase 1 Static Loss · 2025-06-03 | Phase 1 Static Loss · 2025-12-05 |
| 2025-05-01 | Phase 1 Static Loss · 2025-06-17 | Phase 2 Static Loss · 2025-12-17 |
| 2025-06-01 | Phase 1 Static Loss · 2025-06-20 | Phase 2 Static Loss · 2025-11-04 |
| 2025-07-01 | Passed in 17.25 days | Phase 2 Static Loss · 2025-11-04 |
| 2025-08-01 | Phase 2 Static Loss · 2025-09-19 | Phase 2 Static Loss · 2025-11-04 |
| 2025-09-01 | Phase 1 Daily Loss · 2025-10-22 | Phase 1 Static Loss · 2026-01-06 |
| 2025-10-01 | Passed in 9.88 days | Phase 1 Static Loss · 2026-01-06 |
| 2025-11-01 | Passed in 20.12 days | Phase 1 Static Loss · 2026-01-09 |
| 2025-12-01 | Passed in 155.88 days | Phase 1 Static Loss · 2026-01-09 |
| 2026-01-01 | Passed in 45.21 days | Phase 1 Static Loss · 2026-01-15 |
| 2026-02-01 | Phase 2 Static Loss · 2026-03-05 | Phase 2 Static Loss · 2026-03-20 |
| 2026-03-01 | Passed in 78.62 days | Phase 1 Static Loss · 2026-03-23 |
| 2026-04-01 | Passed in 62.62 days | Phase 1 Static Loss · 2026-05-28 |
| 2026-05-01 | Passed in 33.17 days | Phase 1 Static Loss · 2026-05-23 |
| 2026-06-01 | Phase 2 Static Loss · 2026-07-09 | Phase 2 Static Loss · 2026-09-15 |
| 2026-07-01 | Passed in 54.50 days | Phase 1 Static Loss · 2026-09-04 |
| 2026-08-01 | Passed in 111.79 days | Phase 1 Static Loss · 2026-09-24 |

Keep the full cash-flattening rule in research. The no-gate controls inform a separate Funded comparison. A frozen candidate needs validation on unused data and provider eligibility checks before any deployment.
