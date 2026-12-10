# Crypto Prop Evaluation continuation

The two-venue spot filter failed the registered account test. On the 20 benchmark purchases the divergent route completed 11 full challenges and eight by day 30. The unchanged routed parent completed 13 and eight. Earlier 2024 gave one eventual pass and zero early passes for each. Keep the selected Cell 47 V1 unchanged. [Rules frozen before scoring](PROTOCOL.md)

| Calendar and cost | Parent full / by day 30 | Spot-confirmed | Spot-divergent |
|---|---:|---:|---:|
| 2025, 12 purchases censored at year end, base | 6 / 4 | 6 / 3 | 6 / 4 |
| 2025, combined adverse | 5 / 2 | 1 / 1 | 7 / 2 |
| Original 20 purchases, base | 13 / 8 | 10 / 6 | 11 / 8 |
| Original 20 purchases, combined adverse | 15 / 5 | 4 / 2 | 16 / 5 |
| Earlier 2024, 9 purchases, base | 1 / 0 | 1 / 1 | 1 / 0 |
| Earlier 2024, combined adverse | 3 / 2 | 4 / 1 | 0 / 0 |

The two spot venues confirmed 13 of 99 raw parent opportunities in 2025. On the internally scored 2026 trades the divergent arm still had positive stressed expectancy, while earlier 2024 had negative stressed expectancy. The route's full phase timestamps, admission records and failures on both historical controls matched the original archived paths in both cost settings. The account files record each admission and closed trade, fees, funding, drawdown, unresolved positions and phase resets. [2025](spot-train.json) · [2026 trades and original purchase cohort](spot-benchmark.json) · [Earlier 2024](spot-prior.json)

Binance spot USDT and Coinbase Exchange USD contribute three liquid assets each. The input pack contains 162,288 observed hourly closes with an immutable normalized hash and 510 source requests. Spot last trades are signal inputs. Account fills and adverse scenarios use the existing perpetual execution model. The provider's 00:05 reset, actual fill liquidity and commercial authorization remain open. [Spot input receipts](spot-inputs.json) · [Published provider restrictions](../commercial-foundation/PROVIDERS.md)

## Reproduction

The [positioning-led screen](POSITIONING.md) tested 24 entry/exit combinations. One cleared development, the stronger top-position absorption breakout with a 3R/72h bracket. It earned +21.36R base and +18.03R adverse over 180 development trades. On 139 internal trades it lost 15.09R base and 17.94R adverse. The earlier 142 trades returned +2.28R base and −20.81R adverse. It receives zero portfolio allocation. [Frozen nominee](position-freeze.json) · [Development trials](position-train-screen.json.gz) · [Internal](position-internal-screen.json.gz) · [Earlier period](position-prior-screen.json.gz)

Restore the 760 benchmark and 360 prior perpetual objects and pinned V2 simulator using the [PR 288 setup](../commercial-A-20261209/CHECKPOINT.md#reproduction). The spot panel is in Git. From the repository root run the following commands.

```sh
python scripts/research/evaluation_followup/spot_data.py
python scripts/research/evaluation_followup/spot.py --window train
python scripts/research/evaluation_followup/spot.py --window benchmark
python scripts/research/evaluation_followup/spot.py --window prior
```
