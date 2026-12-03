# Crypto hourly reversal result

The [frozen paper-inspired rule](PROTOCOL.md) evaluated BTCUSDT, ETHUSDT and SOLUSDT with 1,656 matched UTC decision hours in the retained May–July 2025 development sample. There were 601 candidate trades on 90 of 92 days, at most one per hour across the three markets. This is 6.53 modeled trades per calendar day, not actionable subscriber signals.

| Month | Candidates | Active days | 0m base bps per trade | 0m stressed bps per trade | 15m stressed bps per trade | 0m stressed PF |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| May | 224 | 31/31 | -3.32 | -13.32 | -21.86 | 0.65 |
| June | 177 | 29/30 | -14.89 | -24.89 | -29.23 | 0.44 |
| July | 200 | 30/31 | -9.28 | -19.28 | -23.60 | 0.51 |

Reject this frozen variant. Frequency was plentiful, but not net edge in any month, even before using the full canonical VIP lifecycle. This does not refute the paper's original result, settle other parameterizations, prove actual fills, or establish account returns. Do not switch signs or tune on the score. The momentum control, raw decisions, win rates and checksums are in the deterministic compressed receipt. No promotion.

Run `python3 scripts/research/mission1/crypto_hourly_reversal.py` from repository root. Three threshold/direction assertions and byte-for-byte reproduction passed. Compare against `gzip -dc docs/research/crypto-hourly-reversal/receipt.json.gz`.
