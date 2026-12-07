# Crypto VIP native 5-minute arrival sensitivity

Inputs and constraints are in [PROTOCOL.md](PROTOCOL.md). Run from repository root with Node 24, installed dependencies, Python 3.11+ and curl. Acquisition is 201 daily Binance USD-M ZIP/checksum pairs, excluding the DOGE series already in the repository. Omit `--fetch` to use cached originals. The assembler rejects bad hashes, timestamp gaps, wrong date/width and invalid OHLC values.

```sh
D=docs/research/crypto-vip-native-5m
C=/tmp/hashibot-native-vip5
S=docs/research/crypto-vip-canonical-smoke
mkdir -p "$C"
python "$D/assemble.py" "$C" --fetch
cmp "$C/manifest.json" <(gzip -dc "$D/manifest.json.gz")
node --import tsx "$S/score.mjs" > "$C/mixed.json"
cmp "$C/mixed.json" <(gzip -dc "$S/scored.json.gz")
node --import tsx "$S/score.mjs" "$C" > "$C/scored.json"
cmp "$C/scored.json" <(gzip -dc "$D/scored.json.gz")
node "$D/compare.mjs" "$C/scored.json" > "$C/comparison.json"
cmp "$C/comparison.json" "$D/comparison.json"
node "$D/check-gap.mjs" "$C"
```

The archived manifest pins the exchange archives and the assembled uncompressed data hash; the source docs and data format are [Binance Public Data](https://github.com/binance/binance-public-data). The completed-order score includes modeled costs and only realized results. The 0/15-minute paired figures compare the same completed signal IDs across resolutions; newly completed or now-censored signals are counted separately.

## Results

The new feed added 57,888 native five-minute candles from 201 checksum-matched daily archives. It resolves timing coverage from **2/25 to 25/25** at five minutes without changing either scanner lineup or any original source plan. All 25 ten-pair signals remained shorts, concentrated on 10 of 26 dates. The other 16 dates had no admission.

| Ten pairs, 15 bps/side + modeled funding | Immediate | 5-minute | 15-minute |
| --- | ---: | ---: | ---: |
| Modeled completed / still open | 16 / 9 | 16 / 9 | 16 / 9 |
| Modeled wins | 11/16 | 11/16 | 11/16 |
| Net realized R | +31.996 | +31.987 | +31.975 |
| Profit factor | 7.011 | 7.009 | 7.001 |

The same 16 positions completed at each delay, with zero modeled missed, expired or unfilled entries. The three-pair arm had four completed, three open, two net wins and +3.776R stressed at each delay. The mixed-resolution scorer without the new input reproduced its checked-in receipt byte-for-byte. On the same ten-pair completed IDs the finer candles increased realized R by about 0.002R at both immediate and 15-minute arrival. Delayed-arrival score and resolved timing are not proof of exchange liquidity, genuine fills or live delivery. The sample is reused, short-only and cutoff-censored; this does not override the negative October bullish/sideways transfer. No strategy or release policy changed.

Verified with 17 focused scanner, routing and paper-outcome tests and a missing-required-candle failure check. Keep the lineup in offline evaluation and do not enable customer delivery based on this comparison.
