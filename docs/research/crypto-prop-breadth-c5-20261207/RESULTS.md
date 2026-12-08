# BTC breadth, C5 and equity protection

The upgrade survived all 23 continuous Funded months. It completed 4 of 20 Challenges, down from 6 of 20 in the saved E-gated C1+C2 replay. The requested full-pass rate above 50% was missed.

[Frozen replay rules](PROTOCOL.md) · [Full receipt](receipt.json.gz) · [Prior E-gated C1+C2 results](../crypto-prop-c1-c2-macro-20261207/RESULTS.md)

## Matched comparison

| Metric | Prior E-gated C1+C2 | Breadth + C5 + throttle |
|---|---:|---:|
| Phase 1 passes | 13/20 (65%) | 9/20 (45%) |
| Full two-step passes | 6/20 (30%) | 4/20 (20%) |
| Median to Phase 1 pass | 24.42 days | 20.42 days |
| Median to full pass | 47.73 days | 47.90 days |
| Challenge paths with firm breaches | 5 | 0 |
| Worst marked Challenge drawdown | 14.58% | 10.91% |
| Challenge-origin payable locks | 1 | 0 |
| Challenge-origin modeled cash, 80% / 90% | $1,432.61 / $1,611.68 | $0.00 / $0.00 |
| Standalone months with payouts | 7/23 | 4/23 |
| Average booked standalone month | +0.73% | +0.42% |
| Worst marked standalone Funded drawdown | 5.85% | 4.96% |
| Standalone Funded modeled cash, 80% / 90% | $7,434.81 / $8,364.16 | $4,317.44 / $4,857.12 |
| Continuous Funded status | Static Loss · 2026-10-28 10:00 UTC | Survived 23 months |
| Continuous ending or breach marked equity | $22,496.81 | $24,342.25 |
| Continuous marked drawdown | 8.11% | 9.74% |
| Continuous locks / payable locks | 5 / 5 | 2 / 1 |
| Continuous modeled cash, 80% / 90% | $5,154.08 / $5,798.34 | $1,375.54 / $1,547.48 |

The upgraded continuous account bottomed at $23,750.81, $1,250.81 above the $22,500 static floor. Protection mode sized 46 continuous entries. Its continuous locks occurred in 2025-10, 2026-08. Its payable lock debited $1,719.43 gross at 2026-08-22 06:00 UTC. The inherited lock checks profit again after flattening and enforces the post-debit static floor.

Marked drawdown is measured from the running equity peak adjusted for withdrawals. The static floor is measured from the original $25,000. Success medians include only runs that completed the stated stage. The starts overlap and use the same dates as the historical reference.

## Matched controls

| Configuration | Phase 1 | Both stages | Median full pass | Worst Challenge drawdown | Continuous status | Continuous modeled cash, 80% / 90% |
|---|---:|---:|---:|---:|---|---:|
| Full upgrade | 9/20 (45%) | 4/20 (20%) | 47.90 days | 10.91% | Survived 23 months | $1,375.54 / $1,547.48 |
| Remove C5 | 9/20 (45%) | 4/20 (20%) | 47.90 days | 10.91% | Survived 23 months | $1,375.54 / $1,547.48 |
| Disable throttle | 11/20 (55%) | 5/20 (25%) | 44.12 days | 12.95% | Static Loss · 2026-01-15 20:00 UTC | $3,317.45 / $3,732.13 |

In the matched throttle-off run, one additional Challenge passed both steps and the continuous account breached in January 2026. The comparison supports keeping the throttle as a Funded risk control for further testing and evaluating Challenge sizing separately.

Breadth admitted 436 of 508 C2 candidates. C5 generated one candidate, ETHUSDT at 2025-07-20 20:00 UTC with BTC ADX 13.57, and never filled. Its continuous attempt was blocked by trend inventory. Removing C5 left every matched trade and payout unchanged.

## Independent Funded months

Each month starts with $25,000. Booked P&L includes fees and funding before withdrawal debits. Modeled cash shows 80% and 90% shares of eligible withdrawals. Open positions at the end of a replay month are marked separately in the receipt.

| UTC month | Prior booked | Upgrade booked | Prior cash 80% / 90% | Upgrade cash 80% / 90% |
|---|---:|---:|---:|---:|
| 2025-01 | -2.57% | -1.27% | — | — |
| 2025-02 | +5.22% | +3.37% | $1,043.91 / $1,174.40 | — |
| 2025-03 | -2.30% | -2.97% | — | — |
| 2025-04 | +0.13% | +0.14% | — | — |
| 2025-05 | +0.15% | -0.14% | — | — |
| 2025-06 | -1.98% | -2.59% | — | — |
| 2025-07 | +6.47% | +5.26% | $1,293.35 / $1,455.01 | $1,051.11 / $1,182.50 |
| 2025-08 | -0.61% | -1.25% | — | — |
| 2025-09 | +5.05% | +5.61% | $1,009.47 / $1,135.65 | $1,121.26 / $1,261.42 |
| 2025-10 | -0.43% | -1.68% | — | — |
| 2025-11 | +4.89% | +2.17% | $978.41 / $1,100.71 | — |
| 2025-12 | -1.71% | -1.87% | — | — |
| 2026-01 | -0.37% | -0.21% | — | — |
| 2026-02 | +5.72% | +4.37% | $1,144.65 / $1,287.73 | — |
| 2026-03 | -0.58% | -0.65% | — | — |
| 2026-04 | +0.08% | +0.09% | — | — |
| 2026-05 | -2.53% | -2.37% | — | — |
| 2026-06 | +0.63% | +0.68% | — | — |
| 2026-07 | -4.35% | -4.16% | — | — |
| 2026-08 | +4.99% | +5.44% | $997.11 / $1,121.75 | $1,087.97 / $1,223.97 |
| 2026-09 | +0.99% | +0.62% | — | — |
| 2026-10 | -4.92% | -4.20% | — | — |
| 2026-11 | +4.84% | +5.29% | $967.91 / $1,088.90 | $1,057.10 / $1,189.23 |

Keep this upgrade in research. Preserve the matched controls and freeze any new candidate before testing on unused dates. Do not use this replay to qualify provider execution.
