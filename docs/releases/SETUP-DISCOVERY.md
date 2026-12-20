# Same-scan review and forward studies

## Operating boundary

A cached permission still takes the fast path. Where an otherwise ready Bybit chart has no usable permission, attach its exact setup, quote timestamp, entry, stop, original target and measured cost to the normal review when due. The same invocation can check it once more only after a successful context commit referencing that chart. Require a later book, unchanged tick and stop, under 90 seconds since confirmation, and all ordinary admission, execution and protection checks. A new review cannot play back an old signal. There is no new paid call, trade quota, balance conversion, venue preference, account or collateral setting.

Reviewers can separately nominate a missing crypto pattern for forward measurement. Study choices cannot authorize entries. Scalp and intraday look for a sweep and recovery of the frozen 5m or 15m range. Swing requires completed four-hour directional support, then a break of the hourly range and a first retest on a later closed candle. No trigger exists until price confirms. The paper entry uses a confirming 5m close. It carries a hypothetical 19 basis points of friction for shorter trades or 24 for swings, with the opposite edge or a measured range projection as the target. This is a conservative screening scenario, without a book or a provider fill. No study field travels into an execution instruction.

## Development replay

Repriced a fixed 19 December 06:10 to 20 December 06:10 EAT window using the archived source quotes, policy, tick and pre-trigger history. Change the stop before tick rounding, preserve targets, recompute costs and confirmation, and take only nonoverlapping observations per instrument and track. Use the managed exit with stop priority on unresolved same-bar touches. Use close only in the first already-started candle. Exclude incomplete horizons. This measures scanner candidates before GPT. R divides the net result by the modeled loss including costs.

| Extra ATR | 5m positive / count | 5m mean R | 15m positive / count | 15m mean R | November DOGE 5m count | DOGE mean R |
|---|---|---|---|---|---|---|
| 0 | 4 / 10 | −0.240 | 12 / 15 | +0.507 | 115 | −0.228 |
| 0.25 | 9 / 17 | +0.007 | 11 / 14 | +0.423 | 131 | −0.293 |
| 0.5 | 12 / 20 | +0.057 | 7 / 12 | +0.082 | 135 | −0.300 |
| 1 | 14 / 23 | +0.042 | 5 / 8 | +0.075 | 120 | −0.221 |

The longer 5m sample is one asset. It uses November development bars and next-open simulated quotes. Both windows informed selection and neither is a holdout. Keep the extra half ATR in shadow, preserve the existing cost limit and leave intraday stops alone. Wider stops increase dollars at risk for a fixed position. A positive average in one small window cannot establish an edge.

## Reproduction and next worker

- Use the restored November archive and development dates from [Closed-frame review](CLOSED-FRAME-REVIEW.md). Run `node --import tsx scripts/research/compare-stop-widths.mjs ARCHIVE 0.5` for each width above. Append `quotes` for the private December capture, using its directory instead. Quote input uses d362-N.json with 85 consecutive candidate tuples at offsets 0 through 765 and bar362-N.json at even offsets 0 through 16 with symbol, frame and OHLC arrays by close time. The private capture and all account data stay outside source control. The extra-width run is needed because the earlier study kept stop distance constant.
- Run `npm run typecheck:ai-execution`, `npm run test:ai-execution` and `npm run check:edge-bundles`. Only market-scanner changes in the compiled dependency comparison. No migration is needed.
- On each review, run [strategy-forward-review.sql](../../scripts/research/strategy-forward-review.sql) read-only. It compares ordinary versus wider quoted scalp admissions on a common universe and independently counts GPT studies, with no inferred approvals for old reviews. It uses full-target comparisons for both arms, complete five-minute paths and stop-first ordering. It requires continuous full bars following response completion for pattern detection. Incomplete paths stay unscored. Missing trigger coverage can suppress triggers. The aggregate includes overlapping observations and is unsuitable for estimating portfolio returns.
- Check review completeness, latency, exact permissions, context changes, fresh-quote success, publication and both owner demo receipts separately. Before any promotion compare nonoverlapping managed exits, net expectancy, adverse excursions, cost stress, per-symbol breadth and usable frequency over new independent market windows. Keep the 774-candidate seed and 1,159-trade ledger frozen. Do not replay, auto-promote, change account settings or infer performance from nominations.
