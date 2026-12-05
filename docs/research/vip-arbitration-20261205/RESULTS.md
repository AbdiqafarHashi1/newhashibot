# VIP signal arbitration and retained-data screen

Production entry point is the existing `market-scanner` under its scanner lease. The default preserves the current entry engine. `VIP_ARBITRATION_MODE=SHADOW` runs the new engine and records reference outcomes without VIP delivery. `PUBLISH` routes eligible card events into the existing canonical reporting worker. Use shadow for qualification. Hosted migration and mode activation are pending.

The engine is signal-only. The service-role transaction commits both the rolling state and the exact lifecycle JSON under the publication envelope. Delivery uses the existing Telegram transport. A same-close setup can generate both durable events. The reporting worker suppresses a watch superseded before delivery and cancellation of a watch that never reached its audience.

Free gets a locked preview of the first confirmed signal from each channel per Nairobi day, then the TP1 or stop result for that same sample. Entry, stop and target prices are omitted from the queued Free payload. A missed or unresolved outcome produces no result card.

## Rule conventions

- Crypto uses Binance USD-M USDT perpetual candles and the rolling 24h quote-volume ranking. The five priority pairs are supplemented by five actively trading USDT perpetuals strictly above 100 million quote volume by default. `VIP_CRYPTO_SYMBOL_BUDGET` can set the total between 5 and 35. A stale or incomplete crypto market batch holds publication.
- CR-4 uses the two latest settled funding records to establish an eight-hour cadence. Missing, stale or different-cadence funding skips the module.
- The owner MT5 investor feed supplies Forex and metal bars and tick volume. Set `VIP_MARKET_DATA=TRUE` on its data-only bridge for D1 and the extended symbols. `VIP_DXY_BROKER_SYMBOL` can map the broker's US Dollar Index. No DXY feed means FX-6 skips. Missing calendar evidence holds Forex and metal entries. The configured Forex intelligence source must produce a verified snapshot within 30 minutes of the decision with high-impact times for USD, EUR and GBP.
- Prior channels, boxes and highs exclude the decision bar where the rule says prior. The order-block and FVG search uses the last 60 eligible 4h bars. FX-6 uses two-sided, two-bar confirmed swing pivots. FX-5 uses UTC Asian, London and New York windows for session VWAP. ATR and RSI follow the existing indicator engine and ADX uses Wilder smoothing. CR-5 keeps its specified 2 ATR entry-distance stop.
- Setup expiration counts closed entry-timeframe candles, with earlier expiry for immediate-next-bar rules. The scanner checks front-run targets on closed observations and on eligible intrabar observations when invoked between boundaries. Under the three requested cancellation reasons, `CORRELATION_BLOCK` also covers falling outside the top two and `EXPIRED` includes a thesis or confirmation that failed its final check.
- Primary TP1 wins are distinct from optional runners. An ambiguous stop and target candle resolves at the stop in primary reference tracking. Runner protection moves to entry after TP1. Missing outcome bars cannot supply a result.
- Historical edge uses up to 60 resolved results on the same symbol and strategy, with partial samples proportionally weighted. Score mappings for expectancy, body fraction, relative volume and two-bar 4h opposing pivots are in `arbitration_engine.ts`. The score orders candidates within each channel. Crypto shadow tracking uses the same 16bps reserve as the retained replay. Forex shadow R is before costs.

## Reproduce

From the repository root with Node 24 and Python 3:

```sh
python3 scripts/research/vip-arbitration-retained-data.py > /tmp/hashibot-vip-retained.json
node scripts/research/vip-arbitration.ts /tmp/hashibot-vip-retained.json baseline
node scripts/research/vip-arbitration.ts /tmp/hashibot-vip-retained.json optimize
node --import tsx --test tests/vipEngine/*.test.ts tests/conditionalSignals/*.test.ts
```

The preparation command reads the retained `personal-edge-20261127/crypto-source-data.tar.gz` only. Its SHA-256 is `2719f4ba0e0f296b6b327671643eb65b0eaaebb13aa68466b01fcb23ffc7ca25`. Use five core pairs, November 1 to November 27 (exclusive), 2026 UTC, 16bps modeled round trip and complete buckets only. The receipt records primary shadow outcomes before subscriber admission. It excludes delivery latency, quote spread, subscriber fills and portfolio returns. The later 30% is internal validation within the retained development sample. Both Mission 1 embargoes remain untouched.

The single-parameter challengers are chosen on the first 70% and compared once against the frozen baseline on the last 30%. Trade outcomes crossing the split are excluded. No parameter change passed the PF and 63% TP1 checks. CR-5 was strongest on the complete sample but failed the TP1 threshold in the later slice. CR-2 lacked sufficient daily history and CR-4 produced no resolved signal. Forex and metals measurement is pending.

Before considering publication, collect source-proven D1, DXY and point-in-time calendar feeds, then run independent Crypto and Forex/metal shadow replays against the same closed-bar path. Report daily selected counts, resolved TP1 outcomes and missing-data coverage for each channel. Leave settings at baseline while collecting that evidence.
