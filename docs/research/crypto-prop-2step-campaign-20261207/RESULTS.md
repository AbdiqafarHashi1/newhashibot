# Crypto Prop 2-Step C1–C3 results

Across 20 equal 90-day windows, **7 starts passed Phase 1** and **5 finished both stages**. The median full pass was **27.29 days among the five successes**. None of those Challenge-origin funded paths made a modeled withdrawal before its 90-day deadline. Two of 23 independent Funded calendar months hit the +5.05% lock and generated modeled cash.

## Data and baseline

The replay used 395 checksum-verified Binance USD-M archives for five USDT perpetuals, including five daily mark-price files that restored the missing June 29, 2026 mark hours. October–December 2024 seeded indicators. Evaluation used January 2025 through November 2026, with the twenty start dates ending August 2026. The input record contains all 10,485 eight-hour funding events in the evaluation period. Commission is 6 bps and adverse slippage is 5 bps per fill. This is an hourly simulation. Same-hour ordering is conservative, quantities are continuous estimates, and payouts are modeled.

The [saved E/G baseline](BASELINE.md) booked +2.67% across May–July 2025 and +6.98% in November 1–26, 2026, with Funded locks in May and November. It tested Phase 1 and Phase 2 as standalone accounts under different rules. The new portfolio produced paired sequential evidence and a broader, reused-date sample. Its standalone May–July 2025 months each lost money. November 2026 locked at +5.14% before debit under the new threshold and all-month window.

## Challenge

| Measure | Result |
| --- | --- |
| Phase 1 passes | 7/20 (35%) |
| Median time to Phase 1 | 24.04 calendar days |
| Full Challenge passes | 5/20 (25%) |
| Median time to full pass | 27.29 calendar days |
| Full-pass time range | 24.42–58.29 calendar days |
| Worst marked peak-to-trough drawdown | 15.73% |
| Static-loss failures | 15/20 |
| Challenge-origin modeled withdrawals by day 90 | 0/20 |

The qualifying start dates were Feb 1 and Mar 1, 2025 and Jan 1, Feb 1 and Aug 1, 2026. The January and February 2026 starts shared the February 28 Verification pass date. Cohorts overlap. Peak-to-trough drawdown and the static loss rule use different reference balances.

## Monthly Funded results

These start each month at $25,000. The booked return includes fees and funding and excludes the modeled gross withdrawal. Month-boundary open positions remain marked without an artificial liquidation. The 80% and 90% cash amounts are alternative shares of one eligible gross debit.

| Month | Entries | Booked return | +5.05% locks | Cash at 80% | Cash at 90% |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2025-01 | 28 | −7.74% | 0 | $0 | $0 |
| 2025-02 | 35 | +1.66% | 0 | $0 | $0 |
| 2025-03 | 13 | +2.65% | 0 | $0 | $0 |
| 2025-04 | 30 | +2.44% | 0 | $0 | $0 |
| 2025-05 | 36 | −1.92% | 0 | $0 | $0 |
| 2025-06 | 32 | −1.88% | 0 | $0 | $0 |
| 2025-07 | 41 | −0.50% | 0 | $0 | $0 |
| 2025-08 | 23 | +0.64% | 0 | $0 | $0 |
| 2025-09 | 23 | −0.19% | 0 | $0 | $0 |
| 2025-10 | 45 | −7.60% | 0 | $0 | $0 |
| 2025-11 | 19 | +3.44% | 0 | $0 | $0 |
| 2025-12 | 26 | −4.16% | 0 | $0 | $0 |
| 2026-01 | 42 | +2.15% | 0 | $0 | $0 |
| 2026-02 | 22 | +6.23% | 1 | $1,246.75 | $1,402.60 |
| 2026-03 | 28 | −1.12% | 0 | $0 | $0 |
| 2026-04 | 34 | −3.57% | 0 | $0 | $0 |
| 2026-05 | 32 | −5.04% | 0 | $0 | $0 |
| 2026-06 | 24 | −0.24% | 0 | $0 | $0 |
| 2026-07 | 36 | −2.44% | 0 | $0 | $0 |
| 2026-08 | 22 | +2.21% | 0 | $0 | $0 |
| 2026-09 | 32 | −1.15% | 0 | $0 | $0 |
| 2026-10 | 23 | −4.71% | 0 | $0 | $0 |
| 2026-11 | 22 | +5.14% | 1 | $1,028.92 | $1,157.54 |
| **Total** | **668** | — | **2** | **$2,275.67** | **$2,560.13** |

The mean standalone booked month was **−0.68%**. The booked locks were **+6.23% on February 28, 2026** and **+5.14% on November 21, 2026**. The +5.05% threshold was crossed between observations, so executable closure booked different amounts. The continuous control hit the static floor on October 30, 2025 and made no withdrawal.

## Engine attribution and friction

| Engine | Closed trades in monthly portfolios | Closed-trade net P&L | Median fees and slippage in R |
| --- | ---: | ---: | ---: |
| C1 FVG | 93 | +$383.00 | 0.073R |
| C2 Donchian | 105 | +$1,709.39 | 0.062R |
| C3 Monday reclaim | 436 | −$5,942.57 | 0.154R |

The fee-drag expectation below 0.04R did not hold at the medians. Closed trades booked $5,290.52 in commissions, embedded $4,408.77 in adverse slippage and paid net $156.85 in funding across monthly runs. These numbers exclude open positions carried at independent month cutoffs. Pairwise correlations of zero-filled daily closed P&L were −0.016 between C1/C2, +0.003 between C1/C3 and +0.018 between C2/C3. These are combined-portfolio observations subject to the shared two-slot admission rules.

## Reproduction

[Protocol](PROTOCOL.md) · [Saved baseline](BASELINE.md) · [Dated simulation receipt and data digests](receipt.json.gz)

```sh
python3 scripts/research/mission1/crypto_prop_2step_data.py
python3 scripts/research/mission1/crypto_prop_2step_campaign.py
PYTHONPATH=scripts/research/mission1 python3 -m unittest -v test_crypto_prop_2step_campaign
```

The data loader fills missing monthly mark hours only from the exact checksum-verified daily archives. Two optional legacy E/G regression tests could not run because their historical JSON fixtures are absent from this workspace. The stored baseline receipts remain the historical comparator.
