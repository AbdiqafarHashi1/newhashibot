# BTCUSDT: September 2–30, 2025

29 contiguous scored dates, 174 production 4h evaluations per strategy, 960 historical bars per decision. Use the [frozen rules](PROTOCOL.md). September 1 was excluded from scoring. This is a single-symbol, one-month 4h proxy, not broker-fill or independent portfolio qualification.

| Portfolio | Proposals / candidate days | Completed | Base net R | Stress net R | Stress realized DD |
| --- | ---: | ---: | ---: | ---: | ---: |
| Primary pullback | 12 / 7 | 5 | -5.42 | -5.77 | 5.77R |
| Continuation | 4 / 4 | 4 | -4.28 | -4.52 | 4.52R |
| Combined, pullback first | 16 / 11 | 9 | -9.71 | -10.29 | 10.29R |

All completed proxy positions lost. Combined added four completed positions, but reduced stressed net performance by 4.52R. Seven proposals occurred while a position was open. None closed via the cutoff. Combined generated a proposal on 11 days out of 29, or 0.55 proposals a day. These are not subscriber signals or executable bid/ask prices. No risk profile, phase, funding, 0/5/15m chart-lifecycle result, or commercial subscription calculation is inferred. Do not add the continuation to VIP on this evidence. Retain existing Personal baseline findings as separate multi-asset, different-model comparisons; this month is a downside finding, not a runtime change.

## Reproduce

Use the cached native BTC 4h prefix of 965 rows (2025-03-25 00:00 through 2025-09-01 16:00 UTC, open times; SHA in receipt). Retrieve the native 4h tail from the same Binance USD-M kline endpoint (opens from 2025-09-01 20:00 inclusive through 2025-09-30 20:00 inclusive, 175 rows). From repository root:

```sh
node_modules/.bin/tsx scripts/research/mission1/btc_september_continuation.ts prefix.json tail.json > result.json
cmp result.json docs/research/btc-september-continuation/receipt.json
```

Local reproducibility: exact byte-for-byte rerun and rejection of a truncated tail both verified. [Date-level receipt](receipt.json).
