# Closed-candle review for three signal tracks

## Changes

- Review intraday first, retain hourly swings and keep scalps selective. Give the reviewer per-instrument ATR in basis points, signed path efficiency over 12 changes, distance from the volume-weighted typical price of the previous 24 candles in ATR units and a fee plus slippage reserve. Missing volume stays unknown. The reference reserve excludes spread and funding. Only current admission prices those costs.
- Aggregate completed UTC hours from 5m candles and completed 4h candles from 15m and 1h. These are derived independently from the same observation, up to six contiguous completed blocks. Omit forming bars. Stop at a missing block, including a weekend. No new feed, GPT request or paid budget. Prefer preserving daily feedback and swing context under the request byte limit. Validate earlier signed reviews under their original schema until expiry.
- Quote initially approved candidates before comparison-only cases. Preserve the existing market, track, model and learning rank order within each group. Break remaining ties using estimated spread and funding capacity. At net 1R, maximum cost is half the difference between target distance and stop distance. Crypto scalps also cap costs at half that stop distance. This changes ordering only. Recheck live price, GPT permission and local criteria. Log holds too. No change to market access, quantity, order submission, owner limits, other accounts or exit logic.
- Keep weekly and daily learning jobs unchanged. Feed evidence into future context requests, never into a previously rejected order. Previous fixed 774-record comparison and the 1,159-trade ledger remain intact.

## Rate-limit recovery

At the December 20 hourly rollover at 04:00 UTC the Bybit receipt reported a rate limit after two public candle calls. Only three observations reached a paid review. The existing one-minute recovery recovered nine symbols but the shared 30-minute context slot had been consumed. Spread symbol starts by 420 ms at busy rollovers, with a 5.5 s ceiling, retaining the request queue and exchange cooldown. When rate limiting removes symbols that the current review covers and more than six minutes remain, defer the paid refresh. Let the existing recovery or scheduled pass claim the slot. Expiring or missing reviews, isolated invalid bars and late quote-only cooldowns do not cause this delay. Do not prolong old permissions, retry paid calls, change the scheduler or replay missed entries.

## Reproduction

Use the archived public development data described in [the November experiment](../research/personal-edge-20261127/experiment.json) and [its results](../research/personal-edge-20261127/RESULTS.md). This is a new comparison of the current scanner orientation against equal-rank ordering. No reserved qualification dataset was opened.

```sh
mkdir -p .tmp/closed-frame
tar xzf docs/research/personal-edge-20261127/crypto-source-data.tar.gz -C .tmp/closed-frame --wildcards 'klines-*-15m*.json.gz' 'klines-*-5m*.json.gz'
node --import tsx scripts/research/closed-frame-review.mjs .tmp/closed-frame
node --import tsx --test tests/aiPolicy/strategyGpt{Context,Runtime}.test.ts
```

Use November 1–26 UTC, inclusive. The archive has 5m DOGE and eight current 15m contracts. Form hourly bars only from complete aligned 15m groups. Apply current Bybit assumptions to Binance candles for a hypothetical sensitivity check. Use next open midpoint, spread of at least two basis points or one tick, 11 bp fees, 5 bp slippage and 1 bp funding reserve for short tracks or 6 bp for swings. Include only complete horizons, process stops first on ambiguous bars, respect opening gaps through stops and use the full structural target or time exit. Suppress overlap within each symbol and track. No GPT, real quote, partial exit, account or provider outcome is imputed.

| Track | Windows | Proposals | Full paths after local and price checks | Nonoverlapping | Positive | Mean R |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Scalp | 7,488 | 1,745 | 145 | 114 | 41 | −0.248 |
| Intraday | 19,668 | 4,697 | 1,226 | 764 | 251 | −0.280 |
| Swing | 4,656 | 1,118 | 331 | 161 | 55 | −0.177 |

The economic tie-break preserved selections in this replay. No historical profitability improvement is demonstrated. The development replays do not establish GPT performance, forex results or future VIP frequency. As a separate detector regression, reuse the [earlier 24-hour window](PAIRED-STRATEGY-CONTEXT.md) to compare original proposals by complete candidate equality. All 725 proposals over 3,395 windows remained identical.

Two alternative triggers stayed outside production. The first directional rejection of the preceding closed hour on 5m, four hours on 15m or three 4h blocks on hourly bars used the opposite range edge. It added no price-and-confirmation eligible scalp and four nonoverlapping swing losses. The second used the first pullback to a fixed prior 24-bar volume-weighted level after three clear candles and one directional confirmation. Its 52 additional scalp proposals yielded no qualifying scalp. A separate hourly first retest after a 4h close beyond the prior five completed blocks averaged −0.105R on nine nonoverlapping cases. These screens were exploratory and too small to promote.

## Next checks

Verify the deployed scanner source and first naturally refreshed context. Compare exact permission sets with source observations, and separate raw candidates, local holds, actual publication, authorization jobs and native fills. For each enabled demo compare by signal ID from the later enrollment date, check protective exits and reconcile uncertain states without resubmitting. Compare subsequent nonoverlapping 7-day and 30-day net R, frequency, cost share and missed winners separately by market, rule version, track and family. Wait for 48h histories to mature. Treat missing evidence as unknown. Never relax controls from a single day.
