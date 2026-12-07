# Crypto Aggressive doubling test

Keep the fixed 5R, one-position pullback at 2% risk for the first connected demo. Reject the frozen 15-minute taker-pressure reversal. It added activity while the pullback was quiet, but it reduced portfolio returns across both transfer windows and the development window. The 3% sizing sensitivity hit the 20% sampled peak breaker during the August-start transfer window at both modeled costs.

## Marked returns with 10 bps adverse fills per side

| Window start | 2% pullback day 60 | 2% pullback day 90 | 3% pullback day 90 | 2% pullback plus reversal day 90 | Extra quiet dates with a reversal |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2025-05-01 (development) | +22.01% | +39.84% | +63.06% | +34.73% | 9 |
| 2025-08-01 (transfer) | +16.65% | +10.13% | +13.48% | +9.83% | 8 |
| 2026-04-01 (transfer) | −0.66% | +5.02% | +6.87% | +1.31% | 13 |

No arm reached double starting equity at any sampled observation up to day 90. The 2% control's worst sampled drawdown was 16.64% at 10 bps adverse fills and 16.41% at 20 bps, both in the August-start window. The 3% arm reached 20.20% and 20.63% respectively in the same window. Peak and daily protections act only at sampled observations and can overshoot their caps.

The 2% combined account admitted 13, 12 and 18 reversal trades, respectively, at the 10 bps cost setting. The reversal contribution was −$206.37, −$11.62 and −$180.97. At 20 bps it was −$225.22, −$63.65 and −$218.14. Combined and control accounts admitted the same swing entries in all six matched 2% and all six matched 3% cases. Only the number of intraday trades, their cash and the resulting equity path changed. Quiet dates are labeled afterward using the matching control and were not available to the strategy at entry. The standalone reversal was negative in every window at both costs.

## Evidence and reproduction

The development replay reproduced the saved 2% and 3% day-90 and terminal results at both costs. The transfer evaluator generated the same development signal geometry as the previously saved primary evaluator. Two transfer windows used 42 verified Binance monthly USD-M kline and funding archives. The receipt pins their URLs and archive digests. Reused May–July data supplies the development comparison and the August warmup, and current retained contract filters supply all three windows. The transfer windows appeared in other project research. They show date transfer for this exact comparison and do not serve as pristine qualification holds. Transfer funding uses published rates and a trade-price mark proxy. Day-90 values are marked before modeled terminal close. Position lifecycle uses conservative OHLC fills and fees, with no native bid/ask or provider execution evidence.

From repository root with locked project dependencies and the retained baseline inputs restored:

```sh
python3 scripts/research/gold-turbo/restore_crypto_validation.py
python3 scripts/research/gold-turbo/prepare_crypto_validation.py
python3 scripts/research/mission1/prepare_qualification_b.py
python3 scripts/research/mission1/personal_crypto_doubling_data.py
PYTHONPATH=scripts/research/mission1 python3 -m unittest -v test_personal_crypto_doubling test_personal_crypto_30pct
python3 scripts/research/mission1/personal_crypto_doubling.py
```

The data preparation command reuses verified local ZIPs when present. Compare the regenerated input and trade-ledger hashes to the [receipt](receipt.json). [Frozen protocol](PROTOCOL.md) · [Trade ledger](trades.json.gz).

## Handoff

Keep the demo preset and both embargoes. Do not retune this trigger on the three measured windows. The owner-derived candidate still needs timestamped Crypto examples, including losses and skipped setups. Freeze the rule and fill-cost model before replaying any independent qualification window. First connected provider trade still needs scoped fill, native protection, restart and exit evidence.
