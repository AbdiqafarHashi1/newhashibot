# Single-engine XAUUSD runner results

The XAUUSD runner and the optional GBPJPY fallback completed zero Challenges and modeled zero rewards. Both kept all accounts above the modeled firm breach thresholds. The 1.5× replay used the existing XAUUSD, GBPJPY and USDJPY conversion tape, totaling 64,861,196 April–October 2026 bid/ask ticks in 21 archives, plus six warmup archives. Only XAUUSD and the optional GBPJPY fallback could trade.

## Challenge results

| Trading scope | Profile | Phase 1 passes | Full passes | Median days to full pass | Max drawdown |
| --- | --- | ---: | ---: | ---: | ---: |
| XAUUSD only | 8% / 5% | 0/20 | 0/20 | — | 6.28% |
| XAUUSD only | 10% / 5% | 0/20 | 0/20 | — | 6.28% |
| XAUUSD with GBPJPY fallback | 8% / 5% | 0/20 | 0/20 | — | 6.84% |
| XAUUSD with GBPJPY fallback | 10% / 5% | 0/20 | 0/20 | — | 6.84% |

No Challenge reached Verification. The maximum drawdowns are marked M5 peak-to-trough measures across all cohorts for that row. All Challenge accounts were observed through the November 1 boundary.

## Monthly Funded and Instant

Funded and Instant booked the same returns on these independent $25,000 monthly starts. The daily Instant equity cap and both reward thresholds were never reached. The cash columns are modeled payouts.

| Month | XAUUSD booked | XAUUSD max drawdown | With fallback booked | With fallback max drawdown | Funded cash | Instant cash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| April | +0.42% | 1.05% | −0.09% | 1.26% | $0 | $0 |
| May | −0.10% | 0.87% | −0.10% | 0.87% | $0 | $0 |
| June | +0.61% | 0.83% | +0.60% | 0.83% | $0 | $0 |
| July | −1.04% | 1.28% | −0.02% | 1.19% | $0 | $0 |
| August | +0.57% | 0.75% | +0.57% | 0.75% | $0 | $0 |
| September | −0.08% | 1.23% | −0.54% | 1.61% | $0 | $0 |
| October | −0.54% | 1.42% | −0.54% | 1.42% | $0 | $0 |

The continuous April-start Funded and Instant accounts both ended at **−0.17% with 2.17% maximum drawdown** for gold alone and **−0.12% with 2.61% maximum drawdown** with GBPJPY. Gold traded on 30 distinct days. The fallback added eight 14:00 UTC trades on days with zero qualifying gold setups. Every opened trade closed on its entry date. There were no delayed 18:00 closes or incurred carry. The highest ending booked monthly return was +0.61%, below the +5.05% Funded lock and +4.75% Instant trigger.

On $25,000, the +1.35% Instant UTC equity cap is $337.50. Its nominal ratio is 27% of a +5% cycle and 28.42% of a +4.75% cycle. The replay continues to evaluate FTMO Instant Best Day on the provider calendar and the post-withdrawal trailing cushion separately. No provider news or payment evidence was inferred.

## Reproduction

The [protocol](PROTOCOL.md) fixes the entry window, causal fallback, modeled fill ordering and drawdown definition. The [receipt](receipt.json.gz) contains 112 scenarios, source archive hashes, candidate counts, entries, exits and reward ledgers. Reuse the [stage-impulse archive preparation](../forex-prop-stage-impulse-20261207/RESULTS.md#reproduction). The adaptive reference replay produced its prior receipt byte for byte after sharing the configurable runner trail multiplier.

```sh
python3 scripts/research/launch/forex_prop_redesign_campaign.py --session-runner
PYTHONPATH=scripts/research/launch python3 -m unittest -v \
  test_forex_prop_xau_runner test_forex_prop_adaptive_campaign \
  test_forex_prop_stage_campaign test_forex_prop_redesign_campaign
(cd research/ftmo-instant && python3 -m unittest -v)
```

Keep this lineup as historical research. The replay produced no grounds to qualify it for a release.
