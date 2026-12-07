# C1+C2 with E macro gate and higher Verification risk

The requested profile completed **6 of 20** Challenges in a **47.73-day median**. One Challenge-origin Funded account made a modeled withdrawal. The 23 independent Funded months produced the same seven payout dates and amounts as the ungated C1+C2 control. The gated continuous account hit the static floor on **October 28, 2026**. The ungated control survived the full window.

All 395 source manifests match the prior Binance perpetual replay. E's saved 4H macro gate admitted 291 of 301 C1 signals and all 508 C2 signals. Signals, exits and data for C1 and C2 come from their existing definitions. The archived E source hashes, prior receipt digest and [protocol](PROTOCOL.md) identify the comparison.

## Rolling 90-day Challenges

| Portfolio and Verification risk | Phase 1 passes | Full passes | Median days to full pass | Worst marked drawdown | Starts with a modeled Funded withdrawal |
| --- | ---: | ---: | ---: | ---: | ---: |
| Saved ungated C1+C2 at 0.90% | 11/20 | 7/20 (35%) | 51.42 | 14.91% | 1 |
| E-gated C1+C2 at 0.90% | 13/20 | 5/20 (25%) | 51.42 | 14.58% | 1 |
| Ungated C1+C2 at 1.10% | 11/20 | 6/20 (30%) | 47.73 | 14.91% | 1 |
| **Requested E-gated C1+C2 at 1.10%** | **13/20** | **6/20 (30%)** | **47.73** | **14.58%** | **1** |

With the gate active, raising Verification risk shortened the median Verification leg from **11.67 to 11.21 days across the same five starts that passed at both risk levels**. A sixth start passed with the higher risk. Including that additional start, the higher-risk group's median Verification leg was **13.85 days**. Phase 1 risk and the static floor are identical across sizing variants. The starts overlap and these medians describe completed paths.

The September 1, 2025 start reached the first withdrawal on **November 21, 2025 at 13:00 UTC**, or **81.54 days from Challenge start**. Modeled cash was **$1,432.61 at 80%** or **$1,611.68 at 90%**. The saved control paid on that same date, with $1,419.62 or $1,597.07 respectively.

## Independent Funded months

Each row starts from $25,000. The new and saved control accounts had identical isolated payout transactions. The two cash columns are alternate shares of the same simulated withdrawal.

| Month | E-gated booked return | Ungated booked return | +4.50% locks | Cash at 80% | Cash at 90% |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2025-01 | −2.57% | −3.11% | 0 | $0 | $0 |
| 2025-02 | +5.22% | +5.22% | 1 | $1,043.91 | $1,174.40 |
| 2025-03 | −2.30% | −2.30% | 0 | $0 | $0 |
| 2025-04 | +0.13% | +0.13% | 0 | $0 | $0 |
| 2025-05 | +0.15% | +0.15% | 0 | $0 | $0 |
| 2025-06 | −1.98% | −3.04% | 0 | $0 | $0 |
| 2025-07 | +6.47% | +6.47% | 1 | $1,293.35 | $1,455.01 |
| 2025-08 | −0.61% | −0.61% | 0 | $0 | $0 |
| 2025-09 | +5.05% | +5.05% | 1 | $1,009.47 | $1,135.65 |
| 2025-10 | −0.43% | −0.43% | 0 | $0 | $0 |
| 2025-11 | +4.89% | +4.89% | 1 | $978.41 | $1,100.71 |
| 2025-12 | −1.71% | −1.71% | 0 | $0 | $0 |
| 2026-01 | −0.37% | −0.37% | 0 | $0 | $0 |
| 2026-02 | +5.72% | +5.72% | 1 | $1,144.65 | $1,287.73 |
| 2026-03 | −0.58% | +0.67% | 0 | $0 | $0 |
| 2026-04 | +0.08% | +0.08% | 0 | $0 | $0 |
| 2026-05 | −2.53% | −2.54% | 0 | $0 | $0 |
| 2026-06 | +0.63% | +1.89% | 0 | $0 | $0 |
| 2026-07 | −4.35% | −4.35% | 0 | $0 | $0 |
| 2026-08 | +4.99% | +4.99% | 1 | $997.11 | $1,121.75 |
| 2026-09 | +0.99% | +1.84% | 0 | $0 | $0 |
| 2026-10 | −4.92% | −5.45% | 0 | $0 | $0 |
| 2026-11 | +4.84% | +4.84% | 1 | $967.91 | $1,088.90 |
| **Total** | — | — | **7** | **$7,434.81** | **$8,364.16** |

All 23 independent accounts completed their months. Mean booked return was **+0.73% gated** and **+0.78% ungated**, with worst standalone drawdowns of **5.85%** and **6.38%**. In June 2025, the same E gate on C1+C2 improved booked return from −3.04% to −1.98% and reduced drawdown from 4.37% to 3.51%.

## Continuous Funded

| Portfolio | Account outcome | Max drawdown | Ending marked equity after debits | Locks paid | Cash at 80% | Cash at 90% |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Requested E-gated C1+C2 | Static breach Oct 28, 2026, 10:00 UTC | 8.11% | $22,496.81 | 5 | $5,154.08 | $5,798.34 |
| Saved ungated C1+C2 | Survived through Nov 30, 2026 | 7.87% | $23,636.43 | 5 | $5,304.38 | $5,967.42 |

The gated account stopped before the independent November payout window. A profitable independent restart in November says nothing about recovery of that continuous account. Static loss is measured from the initial balance; marked drawdown is cash-flow-adjusted peak-to-trough.

## Reproduction

Run `python3 scripts/research/mission1/crypto_prop_c1_c2_macro.py` on the verified [original archives](../crypto-prop-2step-campaign-20261207/RESULTS.md#reproduction). The [dated receipt](receipt.json.gz) includes the requested lineup and individual sensitivity runs. The ungated 0.90% control is the existing [4H upgrade receipt](../crypto-prop-4h-upgrade-20261207/RESULTS.md). Cash results are historical simulation. Provider deployment or trading requires separate qualification.
