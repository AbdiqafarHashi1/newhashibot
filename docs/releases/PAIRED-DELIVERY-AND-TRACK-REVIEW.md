# Owner demo evidence and strategy comparisons

## Scope

An otherwise eligible quote replacement could encounter a monitor lease boundary. A successful invocation may leave the same old timestamp visible. The original authorization already waited for certain concurrent monitors. The price recheck now waits for the same scoped observation on an unchanged proof, an explicit pending proof or an acknowledged observation gap. No second provider request, no new lease and no resubmission. Reuse the existing 12 second sampling budget, wait at most seven seconds, leave at least five seconds of the original window, and require strictly newer financial evidence followed by the existing book, source and account checks. A hard rejection remains final. The change covers the two owner demo environments. Historical misses do not establish how often the new path will help.

[Paired delivery](../../scripts/research/paired-vip-delivery.sql) starts with delivered Telegram opening messages. Use explicit half-open Nairobi bounds. It retains absent projections, disabled or unknown current grants, missing jobs and missing evidence. Each plan counts once. One verified entry on each configured demo is a pair. Entry evidence does not establish matching fill prices, exact exchange timestamps, protection or profitability. Queue and entry seconds are relative to creation of the source plan. Current grants cannot reconstruct deleted history. Inspect the first reason and the decision alongside the final state. Never replay a missed or uncertain entry.

## New development comparisons

Use Node 24 at the repo root. The archive directory is exactly the restored November development directory in [Closed-frame review](CLOSED-FRAME-REVIEW.md). The May–July 2025 market sample is the previously used [qualification B development period](../research/mission1-qualification-b-20261202/RESULTS.md). February and March 2026 GBPUSD and USDJPY bid/ask bars come from the [Forex development protocol](../research/mission1-forex-20261203/protocol.json). These evaluations introduce new rules, a new stop-width point and different exits. The frozen 774 cases, 1,159-trade ledger and final holdouts remain unchanged.

```sh
node --test scripts/research/track-comparison/test.mjs
node scripts/research/track-comparison/run.mjs ARCHIVE > research-results.json
node --import tsx scripts/research/compare-stop-widths.mjs ARCHIVE .75
node --import tsx scripts/research/compare-stop-widths.mjs PRIVATE_DECEMBER_DIRECTORY .75 quotes
```

Read [development.json](../../scripts/research/track-comparison/development.json) for all historical comparisons. Only one DOGE archive covers November 5m. November 15m covers eight assets. Hourly bars aggregate complete intervals only. Some symbols have very little contiguous data. Each style uses 32 closed bars, 14 prior true ranges, a fixed structural target and a next-open scenario. The scalp, intraday and swing holding windows are 12 five-minute, 16 fifteen-minute and 48 hourly bars. Missing or disputed prices cannot be interpolated. Scoring requires a complete horizon, even after an early exit. Duplicates and overlapping trades are excluded within symbol, rule and scenario only. Totals across strategies are correlated. Do not add their returns.

- The scalp and intraday studies test sweeps, pullbacks and volatility expansion. VWAP requires actual exchange volume. Intraday adds first retests. London and New York opening windows use local time and a completed 00–06 UTC range. Gold also has its own session breakout rule.
- Hourly studies include first retests, trend reclaims and 20-bar Donchian breakouts with three completed 4h blocks. Compare full exits, half off halfway to target followed by entry protection, and a 1.5 ATR close-based trail after the first partial. Stop wins on ambiguous bars. Stop adjustments apply from the next bar. No intrabar price sequence is assumed.
- Charge price-only crypto scenarios 19 bps or 24 bps for swings, Gold 6 bps and FX 4 bps with 1.5× stress. These are assumptions. Observed bid/ask bars use executable sides and the prior Forex cost model including round-trip commission, slippage and two days of carry reserve on swings. Require cost at most half the stop and full target net reward at least the net loss. Stress can change eligibility. R is the return divided by modeled initial loss including friction. Null profit factor indicates no negative denominator.
- Half off plus trailing on the Donchian breakout had 31 positive out of 49 and +0.156R mean in November. May–July had 44 positive out of 91 and −0.128R. The FX session sweep was negative in February and March. Adding 0.75 ATR to the existing scalp stop returned −0.045R on 21 recent development cases and −0.296R on 135 November DOGE cases. No automatic promotion, production change to signals, size, leverage, collateral or protection, or additional model calls.

## Next worker and private review

Use [bars.sql](../../scripts/research/track-comparison/bars.sql) for each current roster symbol. Concatenate returned rows into one private JSON array. Use only the actual feed and no synthetic volume. For a daily review, use an entry cohort ending 48 hours before cutoff so swings can mature. Keep incomplete observations in the report. Run `node scripts/research/track-comparison/run.mjs - bars.json START_ISO END_ISO` with explicit UTC offsets. Recompute at later cutoffs only to resolve gaps. The original short Bybit development check used all available rows through 2026-12-20 08:25 EAT, including EURUSD, GBPUSD, USDJPY and Gold. Gold did not have a complete scored sample. Weekend or gap exclusions do not imply losses. No measured economic-calendar feed is in this study.

Verify both predeployment bundles and the two owner grant boundaries. Run the AI suite, typecheck, bundle checks and release CI. Compare natural paired entries after the change, including post-TP1 protection and final outcomes when available. Inspect the next context receipt separately for study nominations. Collect more independent sessions before proposing a rule. Verify actual USDC collateral and separate testnet instrument support before considering a distinct USDC trading path. No balance conversions or changes to venue configuration.

## Isolating invalid model bounds

At 08:40 EAT on 20 December the scanner read ten crypto symbols and 1,800 candles. The new review was held with STRATEGY_CONTEXT_INVALIDATION_NOT_OBSERVED. This proves at least one unobserved or misdirected bound, without identifying the symbol or proving a missed trade. At ingestion of a discovery response, validate the full array for shape, identity, duplicates and cited evidence. Drop a source review with an unsupported bound in its entirety, including studies. Never replace a price or change a decision. Log the affected symbols. Retain the entire request so the latest requested symbol with a missing review holds. All-invalid batches still fail. Revalidate the retained rows against the original generation and existing SQL authority. Cached receipts remain strict. This does not create additional model requests.

Run the mixed-source fixture in tests/aiPolicy/strategyGptContext.test.ts and verify the next naturally completed context. Check the function log for excluded sources and distinguish them from model holds. Include market-scanner in the bundle and publication checks.
