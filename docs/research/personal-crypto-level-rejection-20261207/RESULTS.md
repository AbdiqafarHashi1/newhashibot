# Clear level rejection and the actual 5R swing horizon

The repeated-4H-level rejection with a 1% price target failed. Trend alignment helped in the first two windows and still finished negative in every window. The fixed 5R swing control stays the first demo candidate. Its historic results do not qualify it for a 30% monthly expectation.

| Start | 1% reversal entries | Dates with three entries | 1% targets hit | 1% reversal net | Trend-filtered net |
| --- | ---: | ---: | ---: | ---: | ---: |
| May 2025 | 50 | 3 | 9 | −20.47% | −7.69% |
| August 2025 | 42 | 2 | 6 | −19.92% | −6.74% |
| April 2026 | 38 | 3 | 6 | −20.24% | −20.30% |

Trade-candle simulation with 5 bps taker fees and 10 bps adverse fills per side. The wider 20 bps adverse-fill sensitivity also lost in all six windows/arms. The unrestricted arm had 88 dates with at least one entry out of 272, with eight dates at three. Several runs hit the sampled peak breaker, which reduced observed participation. No intraday arm advances. The model represents one exact approximation of support and resistance. Its no-lookahead rule makes each cluster available only after both pivots are confirmed and their confirming candle is closed, including when the decision shares that close.

## Fixed 5R control

| Start | Planned target range in price | Median target distance | Median hold | Trades closed within 24 hours |
| --- | ---: | ---: | ---: | ---: |
| May 2025 | 6.29%–22.90% | 13.49% | 69.25 h | 3 / 15 |
| August 2025 | 8.46%–23.42% | 15.87% | 65.00 h | 4 / 13 |
| April 2026 | 8.95%–14.03% | 10.97% | 65.75 h | 4 / 11 |

R is the initial distance from signal reference to stop. The target is five times that distance in the favorable direction. The production signal geometry and saved 2% positions give the price-target figures before modeled execution friction. Holds include stops, targets and terminal closures. The 4H timeframe is the signal cadence. The 192-bar maximum is 32 days, and the longest observed hold across these windows was 404 hours. Closing earlier at 1R–4R already underperformed the 5R comparator across the original two-window study. [Exit ladder](../personal-crypto-exits-20261207/RESULTS.md)

Used existing prepared inputs from the [three-window comparison](../personal-crypto-doubling-20261207/RESULTS.md), with no downloads or reserved data. Reproduce from the repository root after preparing those inputs.

```sh
PYTHONPATH=scripts/research/mission1 python3 -m unittest -v test_personal_crypto_level_rejection
python3 scripts/research/mission1/personal_crypto_level_rejection.py
```

[Protocol](PROTOCOL.md) · [Receipt](receipt.json)

Keep demo 2% fixed 5R. Avoid retuning this entry or repeating the prior one-percent mechanisms. If pursuing shorter swings, freeze one structural target rule before comparison and keep the 5R control, the original candidate dates and both holdouts intact. Verify venue fills and protection when the demo connection is available.
