# H1-aligned M15 trend pullback results

The pure pullback and split runner produced **zero full Challenge passes and zero modeled payouts**. Four 8% starts and one 10% start reached Verification. All Challenge-origin paths eventually breached the modeled static loss floor before funding.

The replay used 71,443,410 Exness bid/ask ticks across 28 April–October 2026 XAUUSD, GBPUSD, USDJPY and EURUSD archives and eight February–March warmup archives. The 1.5× stress applies to modeled commission and market/stop slippage and the carry reserve. Native spreads remain in the source. The [protocol](PROTOCOL.md) freezes the preceding-three-bar pullback convention, holiday handling, lot-valid 50/50 partial and conservative M5 execution. These reused dates are development evidence.

## Challenge

| Profile | Phase 1 passes | Median days to Phase 1 | Full passes | Median days to full pass | Worst marked drawdown |
| --- | ---: | ---: | ---: | ---: | ---: |
| 8% / 5% numerical | 4/20 | 13.99 | 0/20 | — | 16.62% |
| 10% / 5% | 1/20 | 11.36 | 0/20 | — | 18.22% |

No historical path showed time from Challenge start to first payout. Counts across overlapping starts are correlated. The reported drawdown is peak-to-trough within an account stage, so it can exceed the loss floor set from initial capital.

## Monthly Funded and Instant

Trade counts are filled entries. The half close and runner close are counted together. Amounts below are booked trading returns and simulated cash on independent $25,000 starts.

| Month | Funded trades | Funded booked | Instant trades | Instant booked | Modeled payout, each mode |
| --- | ---: | ---: | ---: | ---: | ---: |
| April | 81 | −3.49% | 80 | −3.58% | $0 |
| May | 78 | −4.39% | 73 | −2.54% | $0 |
| June | 81 | −0.30% | 77 | −0.86% | $0 |
| July | 97 | −3.75% | 91 | −5.49% | $0 |
| August | 83 | −4.74% | 79 | −4.47% | $0 |
| September | 90 | −2.20% | 86 | −1.57% | $0 |
| October | 73 | −9.72%¹ | 90 | −8.96%¹ | $0 |
| **Total entries** | **583** | — | **576** | — | **$0** |

¹ October’s Funded and Instant runs breached while positions remained open, leaving 582 and 574 closed trades across their monthly runs. Their worst standalone marked drawdowns were 10.74% and 10.20%. The continuous April-start accounts breached on June 2 and June 3, respectively, at 11.20% and 10.21% maximum drawdown. The Funded +5.05% lock never triggered.

The standalone May Instant account first crossed its +4.75% reward threshold on May 19 at 13:35 UTC with **$1,227.71 booked (+4.91%)**. Its Best Day was **32.22% of net profit** at that time, above the 30% provider rule. Its booked profit peaked at **$1,300.99**, but the replay withheld the request and the month ended at −2.54%. [FTMO Instant objectives](https://ftmo.com/en/trading-objectives/).

## Split and guard evidence

- The monthly Funded ledger has **189 closed trades with a partial** out of 582 completed trades. Those trades booked **$10,104.48 in partial-leg gains and $11,146.57 in runner-leg gains**. These are conditional amounts among trades that reached the partial. All four symbols’ combined Funded closed P&L remained negative.
- The UTC Instant profit cap latched on 18 standalone account days. The largest booked daily result was **$438.04 (+1.75%)** on July 30, where the two-position M5 mark crossed the $312.50 threshold between observations. The replay flattens on that observable event. This bar resolution cannot verify an exact simultaneous intrabar cap fill.
- The calendar blocked 143 otherwise eligible signals across the nine configured US and England/Wales holidays. No recorded exit was delayed past its 18:30 boundary or remained open overnight. No actual cash transfer or production/provider fill was verified.

## Reproduction

Reuse the [four-symbol archive preparation](../forex-prop-adaptive-20261207/RESULTS.md#reproduction) and existing GBPUSD bid/ask for April–October. The only new download was missing GBPUSD warmup data. The previous dual-session receipt was byte-identical when rerun through the shared risk and equity-cap hooks. The [dated receipt](receipt.json.gz) includes trade legs, holiday-suppressed signals, cash and observed breach fields for all 56 account paths.

```sh
python3 scripts/research/launch/acquire_exness_history.py --symbols GBPUSD \
  --months 2026-02,2026-03 --out .tmp/prop-redesign/stage-warmup
python3 scripts/research/launch/forex_prop_redesign_campaign.py --trend-pullback
PYTHONPATH=scripts/research/launch python3 -m unittest -v \
  test_forex_prop_trend_pullback test_forex_prop_m15_dual_session test_forex_prop_xau_runner \
  test_forex_prop_adaptive_campaign test_forex_prop_stage_campaign test_forex_prop_redesign_campaign
(cd research/ftmo-instant && python3 -m unittest -v)
```

Leave the configuration in research.
