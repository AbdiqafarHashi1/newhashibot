# C1+C2+C4 Crypto Prop 4H upgrade

The requested 4H portfolio passed Phase 1 in **11/20** starts and both stages in **2/20**. It made five simulated standalone Funded payouts in 23 months and survived the continuous Funded run. In the matched C1+C2 control, removing only C4 raised full passes to **7/20**, with seven standalone payout months and one Challenge-origin Funded withdrawal.

The replay reused all 395 archive manifests, including both trade and mark prices and 10,485 archived eight-hour funding settlements. C1 and C2 retained their 301 and 508 signals, respectively, and C4 added 165. C3 generated zero signals in the upgrade. The original C1–C3 receipt was reproduced byte for byte after parameterizing the replay engine. See the [frozen protocol](PROTOCOL.md) and [prior comparison](../crypto-prop-2step-campaign-20261207/RESULTS.md).

## Challenge

| Lineup | Phase 1 passes | Median days to Phase 1 | Full passes | Median days to full pass | Worst marked drawdown | Challenge-origin withdrawals |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Prior C1+C2+C3 with prior sizing and lock | 7/20 | 24.04 | 5/20 | 27.29 | 15.73% | 0 |
| Requested C1+C2+C4 | 11/20 | 24.63 | 2/20 | 43.17 | 15.01% | 0 |
| Matched C1+C2 at new sizing and lock | 11/20 | 20.38 | 7/20 | 51.42 | 14.91% | 1 |

The requested lineup passed both stages from September 1, 2025 and February 1, 2026. Seven of 20 paths breached the static loss limit, versus four in the matched control. Medians are among completed paths, and the starts overlap. The control’s September 1, 2025 Challenge origin made one modeled Funded withdrawal of **$1,419.62 at 80% or $1,597.07 at 90%** within its 90-day horizon.

## Independent Funded calendar months

Each account starts with $25,000. Closed return includes trade costs and excludes modeled payout debits. The comparison column uses the matched C1+C2 control.

| Month | Requested booked return | +4.50% locks | Modeled cash at 80% | Modeled cash at 90% | C1+C2 booked return |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2025-01 | −1.72% | 0 | $0 | $0 | −3.11% |
| 2025-02 | +5.02% | 1 | $1,004.61 | $1,130.18 | +5.22% |
| 2025-03 | −0.58% | 0 | $0 | $0 | −2.30% |
| 2025-04 | +0.14% | 0 | $0 | $0 | +0.13% |
| 2025-05 | +0.15% | 0 | $0 | $0 | +0.15% |
| 2025-06 | −3.54% | 0 | $0 | $0 | −3.04% |
| 2025-07 | +5.45% | 1 | $1,089.95 | $1,226.20 | +6.47% |
| 2025-08 | −0.61% | 0 | $0 | $0 | −0.61% |
| 2025-09 | +3.33% | 0 | $0 | $0 | +5.05% |
| 2025-10 | +0.72% | 0 | $0 | $0 | −0.43% |
| 2025-11 | +2.34% | 0 | $0 | $0 | +4.89% |
| 2025-12 | −1.71% | 0 | $0 | $0 | −1.71% |
| 2026-01 | −0.37% | 0 | $0 | $0 | −0.37% |
| 2026-02 | +6.28% | 1 | $1,256.34 | $1,413.38 | +5.72% |
| 2026-03 | +0.12% | 0 | $0 | $0 | +0.67% |
| 2026-04 | −0.49% | 0 | $0 | $0 | +0.08% |
| 2026-05 | −1.62% | 0 | $0 | $0 | −2.54% |
| 2026-06 | +3.20% | 0 | $0 | $0 | +1.89% |
| 2026-07 | −4.87% | 0 | $0 | $0 | −4.35% |
| 2026-08 | +5.73% | 1 | $1,146.80 | $1,290.15 | +4.99% |
| 2026-09 | +1.29% | 0 | $0 | $0 | +1.84% |
| 2026-10 | −3.07% | 0 | $0 | $0 | −5.45% |
| 2026-11 | +5.59% | 1 | $1,118.19 | $1,257.97 | +4.84% |
| **Total modeled cash** | — | **5** | **$5,615.89** | **$6,317.87** | — |

The requested lineup averaged **+0.90% booked per standalone month**, with **4.89%** worst marked drawdown. The matched C1+C2 control averaged **+0.78%**, with **6.38%** worst marked drawdown and seven locks totaling **$7,434.81 at 80%** or **$8,364.16 at 90%**. Each standalone month survived in both versions.

## Continuous Funded accounts

| Lineup | Reached November 30, 2026 | Max drawdown | Booked net trading P&L before debits | Ending marked equity after gross debits | Locks | Cash at 80% | Cash at 90% |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Requested C1+C2+C4 | Yes | 7.85% | +$4,912.94 | $23,749.56 | 5 | $4,930.70 | $5,547.04 |
| Matched C1+C2 | Yes | 7.88% | +$5,266.90 | $23,636.43 | 5 | $5,304.38 | $5,967.42 |
| Prior C1+C2+C3 | No, breached October 2025 | 10.22% | — | — | 0 | $0 | $0 |

C4 contributed **+$919.29** across 37 closed trades in the requested lineup’s independent Funded months, with **0.048R** median commissions plus slippage. C1 and C2 contributed +$2,829.17 and +$1,496.27 in those same shared slots. C4’s positive attribution coexisted with lower full-pass and standalone payout counts versus the matched control. Slot contention and path-dependent sizing can change the combined outcomes.

## Saved E/G rules on the matched May–July 2025 window

The saved E/G baseline booked +2.67% for May–July as a Funded path under its original rules and three-symbol universe. This five-symbol diagnostic isolates transferable rules, keeps the new thresholds fixed, and uses the archived E/G source hashes. No legacy 1H or 15m entry is admitted to the new portfolio.

| Added rule | May booked | June booked | July booked | Continuous ending marked return after payout |
| --- | ---: | ---: | ---: | ---: |
| No E/G overlay | +0.15% | −3.54% | +5.45% | −3.93% |
| E 4H macro gate | +0.15% | −2.49% | +5.45% | −2.88% |
| G EMA100 crossing guard | −0.65% | −2.74% | +4.83% | −3.90% |
| G SuperTrend stop overlay | +0.32% | −3.37% | +4.78% | −3.17% |

E’s macro gate made the largest improvement at **+1.05 percentage points** on the continuous path and preserved July’s standalone lock. None of these overlays made the continuous period profitable after the gross debit. This diagnostic used the same development dates as the baseline review and does not qualify a rule for release.

## Reproduction

Use the [existing input archives](../crypto-prop-2step-campaign-20261207/RESULTS.md#reproduction). The [receipt](receipt.json.gz) contains both main lineups, the archived receipt digests and May–July diagnostics. Follow the [frozen protocol](PROTOCOL.md) for modeled accounting assumptions.

```sh
python3 scripts/research/mission1/crypto_prop_4h_upgrade.py
PYTHONPATH=scripts/research/mission1 python3 -m unittest -v \
  test_crypto_prop_4h_upgrade test_crypto_prop_2step_campaign \
  test_crypto_prop_native_policy.NativePolicyTests.test_month_floor_and_reset_use_observed_equity
```

The modeled cash is historical research, with no withdrawals or live trading executed.
