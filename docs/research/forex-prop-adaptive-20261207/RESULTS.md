# Multi-Regime Adaptive Prop Engine results

The router generated entries in all seven months. Two 8%/5% starts completed the Challenge on the same August quote path. Both later breached the Funded loss limit before a reward. No strict 10%/5% start completed Verification. Standalone Funded and Instant payouts were **$0 in each month**.

The test includes 71,273,049 native Exness bid/ask observations across 28 April–October 2026 XAUUSD, GBPJPY, USDJPY and EURUSD archives, plus eight February–March warmup archives. The run used 1.5× modeled commissions, market/stop slippage and carry reserve, with observed spreads. The [frozen protocol](PROTOCOL.md) documents the M5 execution order, total-equity sizing and live-evidence limitations.

## Challenge

| Profile | Phase 1 passes | Median days to Phase 1 | Full passes | Median days to full pass | First rewards |
| --- | ---: | ---: | ---: | ---: | ---: |
| 8% / 5% numerical profile | 3/20 | 11.53 | 2/20 | 22.01 | 0/20 |
| 10% / 5% FTMO Swing reference | 3/20 | 13.49 | 0/20 | — | 0/20 |

The August 1 and August 8 starts passed Phase 1 together on August 19 and Verification together on August 26. Their respective full completion times were 25.51 and 18.51 calendar days. The two funded paths were identical and breached the static loss rule on October 16. The longer replay ultimately observed a static floor breach on every Challenge-origin account, across Phase 1, Verification, or Funded. The two overlapping passes establish an observed path and do not establish a repeatable pass rate or expected time to first payout.

## Monthly Funded and Instant

These figures are booked P&L and simulated cash on independent $25,000 starts. A floor breach depends on marked equity and can occur while the booked balance remains above the floor. The Funded closed-profit lock and Instant payout threshold triggered zero times.

| Month | Funded booked | Funded cash | Instant booked | Instant cash |
| --- | ---: | ---: | ---: | ---: |
| April | −10.00%¹ | $0 | −9.12%¹ | $0 |
| May | −5.57% | $0 | −5.77% | $0 |
| June | −6.35% | $0 | −5.94% | $0 |
| July | −9.80%¹ | $0 | −4.87% | $0 |
| August | +1.18% | $0 | −2.01% | $0 |
| September | −5.91% | $0 | −4.59% | $0 |
| October | −7.98% | $0 | −6.18% | $0 |

¹ The loss floor was breached during the month. Both continuous April-start accounts stopped at their respective April breach. At exactly +4.60% gross on $25,000, the modeled 90% share would be $1,035 on an eligible request. The simulation checks Prague-day Best Day and trailing headroom independently of the UTC profit cap. No payment receipt or restricted-news calendar was obtained.

## Engine and guard diagnostics

| Engine | Eligible signals | Closed Funded trades | Funded net | Closed Instant trades | Instant net |
| --- | ---: | ---: | ---: | ---: | ---: |
| Session breakout | 145 | 114 | −$736.96 | 119 | −$732.36 |
| H1 pullback | 24 | 17 | −$823.96 | 15 | −$451.00 |
| Range reversion | 375 | 285 | −$9,531.53 | 300 | −$8,436.61 |

The attribution uses trades from the seven monthly portfolios, with actual contention for the two account slots. Each engine contributed a loss under that portfolio selection. Range reversion supplied the most signals and losses. April and October produced 71 and 78 signals respectively. Reopening participation did not remove the loss in either month.

Across the 56 paths, the UTC loss circuit breaker latched 18 times. The Instant profit cap latched once, on October 6. That standalone day booked $262.54 against the $262.50 target after execution. Ten time-box exits used the first executable quote after the 18:00 UTC control because the required opening quote was absent at the exact cutoff. These event counts include overlapping scenarios.

## Reproduction

Reuse the [stage-impulse quote archives](../forex-prop-stage-impulse-20261207/RESULTS.md#reproduction) and the [existing EURUSD April–October inputs](../forex-prop-redesign-20261207/RESULTS.md#reproduction-and-scope). The [dated receipts](receipt.json.gz) contain input digests, per-engine signals, trades, stage changes, observed floor failures, and modeled payout fields.

```sh
python3 scripts/research/launch/acquire_exness_history.py --symbols EURUSD \
  --months 2026-02,2026-03 --out .tmp/prop-redesign/stage-warmup
python3 scripts/research/launch/forex_prop_redesign_campaign.py --adaptive
PYTHONPATH=scripts/research/launch python3 -m unittest -v \
  test_forex_prop_adaptive_campaign test_forex_prop_stage_campaign test_forex_prop_redesign_campaign
(cd research/ftmo-instant && python3 -m unittest -v)
```

The staged impulse replay produces the original receipt byte for byte through the shared account hooks. Leave the adaptive portfolio in research only.
