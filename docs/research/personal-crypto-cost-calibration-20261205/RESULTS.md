# Personal Crypto execution costs and selection

The previous cost model charged 5 basis points of taker commission plus 3 basis points of adverse execution per side in base, or 5 plus 10 in stress. That is 0.16% or 0.30% round trip on notional, plus any recorded funding separately. The 10 bps reserve per side was an adverse model assumption, not an observed venue fee. Bybit publishes 5.5 bps non-VIP taker and 2 bps maker for perpetuals, with regional and account variation. Binance's 5 bps comparator preserves the earlier assumption and requires user commission verification per account. [Bybit fees](https://www.bybit.com/en/help-center/article/Trading-Fee-Structure)

| BTC/ETH top-of-book · one-second observation | Binance Futures | Bybit |
| --- | ---: | ---: |
| Eligible side observations | 17,105 | 17,019 |
| p95 adverse touch cost / side | 1.12 bps | 1.17 bps |
| p99 adverse touch cost / side | 2.30 bps | 2.40 bps |
| p99.9 adverse touch cost / side | 5.75 bps | 5.59 bps |
| Count above 10 bps | 7 | 6 |

The historical public BTC/ETH sample supports 2 and 3 bps per side as ordinary and calibrated-tail scenario reserves for the sampled markets. The observed adverse touch includes spread and short-delay quote change, with adequate visible size for the $1,000 reference notional. Quote depth beyond the top, actual fills, engine latency, queue priority and correlated market exits remain unverified. Apply the lower BTC/ETH reserves only in the calibrated sensitivity. Preserve 3/10 bps on other symbols and keep the separate 30 bps adverse benchmark.

## Retained lineup

The original 4H pullback and 4H continuation each contributed positive net cash inside the pair in both cost-calibrated tail scopes. Keep the exact entries, stops, original full target and 1% decision allowance as the paired demo comparison.

| Account replay · fixed 1% risk | May–July 2025, 3 pairs | November 1–26, 2026, 10 pairs |
| --- | ---: | ---: |
| Legacy 30 bps stress | +12.00%, 53 entries | +16.88%, 17 entries |
| Binance calibrated tail | +15.14%, 52 entries | +16.94%, 17 entries |
| Bybit calibrated tail | +14.60%, 52 entries | +16.81%, 17 entries |

The explicit 1.5% allowance returned +24.82% Binance / +22.80% Bybit over the three-month sample and +13.56% / +13.51% in November. At 2%, the three-month totals were +16.55% / +16.07%, and November +10.68% / +10.64%. Larger trades consumed a larger share of the unchanged 3% aggregate budget, reducing participation. Keep 1% for the paired demo candidate. No completed month reached the 30% account objective. Both 1% calibrated-tail arms had a negative June and sampled historical drawdown around 15%. Results are after modeled trade costs and funding, before subscription.

The 5m shock-fade challenger fails the transfer and contribution requirements despite lower BTC/ETH cost assumptions. No Turbo release. Replays reuse observed December-embargo-free development intervals and estimate costs. They leave a standalone continuation release, independent validation and connected demo execution as prerequisites. No credentials, deployment, real order or new release was used.

## Reproduction

Restore the retained inputs and the two M5 archives from the preceding [lineup study](../personal-crypto-selection-20261205/RESULTS.md). Fetch the 12 public quote archives from [Tardis](https://datasets.tardis.dev/), using the file naming convention `<venue>-<date>-<symbol>.csv.gz`. Each source SHA-256 is recorded in [quotes.json](quotes.json).

```sh
python3 scripts/research/mission1/personal_crypto_quote_costs.py /path/to/quote-archives
python3 scripts/research/mission1/personal_crypto_cost_replay.py /path/to/november-m5-archives
python3 -m unittest discover -s scripts/research/mission1 -p 'test_personal_crypto*.py'
```

Next capture account-scoped venue fee/maker flags, effective spread and realized delay against the same symbols and size, then verify the original pair in an independent time-matched window without changing its exits. Keep the 30 bps benchmark as the adverse scenario and preserve the holdouts. [Frozen protocol](PROTOCOL.md) · [Model receipt](replay.json)
