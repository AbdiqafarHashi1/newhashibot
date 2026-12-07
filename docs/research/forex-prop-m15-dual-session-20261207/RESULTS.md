# M15 Dual-Session Prop Engine results

The two active setups increased the standalone Funded replay from the old runner’s 30 entries across seven months to **504 entries**, or **72.0 per month**. That exceeds the requested 20–30 range. The Instant monthly restarts filled 495 entries, or 70.7 per month. Both profiles completed one Challenge each from the **same August 8 start**. No Funded or Instant account qualified for a withdrawal.

April–October 2026 inputs comprise 64,861,196 quote ticks across 21 Exness bid/ask archives for XAUUSD, GBPJPY and USDJPY currency conversion, plus six warmup archives. Trading is restricted to XAUUSD and GBPJPY. Commission and market/stop slippage were stressed at 1.5×, with the observed spread and inherited carry assumption. The primary replay contains 56 account paths plus 16 isolated Funded diagnostics. All runs reuse development dates.

## Challenge

| Profile | Phase 1 passes | Full passes | Median days to full pass | Max drawdown | Entries across 20 starts |
| --- | ---: | ---: | ---: | ---: | ---: |
| 8% / 5% numerical | 3/20 | 1/20 | 13.30 | 12.57% | 1,554 |
| 10% / 5% | 2/20 | 1/20 | 16.76 | 18.56% | 1,550 |

Each median is one completed path. Both cohorts began on August 8. The 8% and 10% paths cleared Verification on August 21 and August 24, respectively. They completed 177 and 170 Funded-stage trades, ended Funded at −0.03% and −0.44%, and had no first request by November 1. Fourteen starts per profile breached the static loss limit. Peak-to-trough marked drawdown can exceed the 10% loss limit from starting capital because its reference is a later equity peak. Counts across starting dates overlap and are not independent.

## Monthly Funded and Instant

Counts are filled entries. At funded and instant loss-floor termination in April, one entered position per account remained open at the breach point, so closed trades totaled 503 and 494 respectively. Returns are closed P&L from the seven independent $25,000 monthly starts.

| Month | Funded entries | Funded booked | Instant entries | Instant booked | Modeled payouts, each mode |
| --- | ---: | ---: | ---: | ---: | ---: |
| April | 46 | −9.90%¹ | 49 | −9.79%¹ | $0 |
| May | 68 | −9.40% | 67 | −9.89% | $0 |
| June | 78 | −3.96% | 75 | −5.13% | $0 |
| July | 79 | −3.91% | 77 | −4.02% | $0 |
| August | 78 | −4.09% | 78 | −3.35% | $0 |
| September | 76 | −0.25% | 73 | −1.88% | $0 |
| October | 79 | +1.31% | 76 | +0.90% | $0 |
| **Total entries** | **504** | — | **495** | — | **$0** |

¹ The modeled marked loss floor was breached. The continuous Funded and Instant accounts also stopped in April at the same respective points. Worst marked drawdown across monthly Funded runs was **10.64%** and across monthly Instant runs **10.35%**. The +5.05% Funded lock, +1.25% Instant UTC equity cap and +4.75% Instant reward condition did not fire. An XAUUSD position opened June 19 at 13:15 UTC could not exit at 18:30 UTC in the archive. The first available quoted exit was June 21 at 22:00 UTC. Eight cohort records contain this same quote gap. Exness lists June 19 as a [market holiday](https://get.exness.help/hc/en-us/articles/17923046759836-Holiday-trading-hours).

## Frequency and attribution

At the requested limits, A generated 1,136 signals and B generated 184. In the combined monthly Funded accounts, the sweep produced **462 closed trades and −$6,943.74**, and the pullback **41 and −$605.68**. Combined monthly Instant recorded **456 and −$7,639.87** for A and **38 and −$651.32** for B.

The unchanged pullback in isolation produced **16–22 Funded entries per month** and reached the 20–30 band in four of seven months. It produced no payout and breached the continuous account’s static loss limit. The isolated sweep produced **57–79 Funded entries per month**, no payout and a continuous April breach. These diagnostics measure contention effects with the same filters and risk. Neither isolation was selected for release.

## Reproduction

Use the same [quote preparation](../forex-prop-stage-impulse-20261207/RESULTS.md#reproduction) for gold, GBPJPY and USDJPY. The [frozen protocol](PROTOCOL.md) and [dated receipt](receipt.json.gz) contain the session, stop, equity cap, arbitration, risk and payout evidence. Historical news and provider-side execution and payouts remain unverified.

```sh
python3 scripts/research/launch/forex_prop_redesign_campaign.py --m15-dual-session
PYTHONPATH=scripts/research/launch python3 -m unittest -v \
  test_forex_prop_m15_dual_session test_forex_prop_xau_runner \
  test_forex_prop_adaptive_campaign test_forex_prop_stage_campaign test_forex_prop_redesign_campaign
(cd research/ftmo-instant && python3 -m unittest -v)
```
