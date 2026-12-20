# Kline backup audit and release boundary — 19 December 2026

## 20 December update

The [recovery scanner](../releases/SCALP-AND-RECOVERY.md) can now screen missing crypto symbols on approved Binance USD-M data and prioritize the next native reads in the same slot. The original 19 December audit below predates this separate, read-only use. Bybit-origin publication and monitoring still require Bybit evidence.

## Actual publishing path

`market-scanner` calls `discoverStrategyGptOpportunities`. Its 5m, 15m and 1h
observations, paid GPT context, immutable candidate receipt and fresh admission
quote all use the shared Bybit reader. The separate AI-origin discovery path
also uses that reader for its four context frames and daily bars. Before this
change, neither reader had an alternate Bybit transport endpoint.

The shared public queue now tries Bybit's official `api.bytick.com` mainnet
endpoint after a transport failure or HTTP 5xx from `api.bybit.com`. It retains
the same native instrument, canonical Bybit source identity and last-trade price
basis. This can restore **actual public signal publication**, subject to all
existing strategy, context, economics, source permission and account gates.

Bybit documents both mainnet endpoints in its
[integration guide](https://bybit-exchange.github.io/docs/v5/guide#authentication).
Its [rate-limit documentation](https://bybit-exchange.github.io/docs/v5/rate-limit)
requires honoring provider limits and access-denial cooldowns. This change does
not move authenticated account calls, credentials or order submission to a new
host.

## Transport and candle safeguards

- Only the two fixed official Bybit hosts are used for this failover. Requests
  remain unauthenticated GETs with redirects rejected.
- One read retains its existing maximum of three attempts, six-second attempt
  timeout, token budget, four-request concurrency limit and backoff. An official
  backup attempt consumes that same budget; it does not start another retry tree.
- Transient Bybit failures count against the circuit once the bounded logical
  read is exhausted. This lets parallel frame requests reach a healthy backup.
  Binance retains its original per-attempt circuit accounting.
- HTTP 403, 418, 429, 451, native `10006`, an active saved cooldown, malformed
  response JSON and invalid source evidence do not trigger a host bypass.
  Rate responses honor the later valid Retry-After or native reset timestamp.
  Concurrent responses preserve the longest hold; an in-flight success cannot
  clear an active restriction.
- Source contracts, quote freshness, closed-bar timing, candle continuity,
  timeframe, positive prices and volumes are revalidated as before. There is no
  currency conversion, symbol substitution or mixing of candle venues.
- Valid current-window cached candles remain usable by individual symbol and
  timeframe. A corrupt cached current window is fetched again in full. A corrupt
  cached suffix discovered at rollover gets one full native rebuild. Missing or
  delayed fresh bars never cause stale history to be presented as current.
- An unavailable frame remains absent from context. Other available symbols and
  frames are retained, and independent valid candidates can still publish.
- Weekend Forex/Gold entry gates, native execution quote/protection checks,
  account brains and immutable existing plans are unchanged.

## Observable receipts

Validated discovery through the official alternate endpoint records
`FALLBACK_HEALTHY`. Existing source status exposes counts such as
`api.bytick.com/kline`, `api.bytick.com/tickers` and
`api.bytick.com/instruments-info`. Primary endpoint keys retain their existing
names. Counts and weights include each network attempt once; the later fresh
quote checkpoint only saves its unsaved delta.

A rate/access restriction or incomplete acquisition still reports a degraded or
unavailable source. Backup success in a local test is not a production failover
receipt or evidence of a provider fill.

## Binance boundary established by the audit

A bounded read-only production query of `hashibot_private.ai_market_rights`
returned one row: Bybit, reference
`owner-confirmation:2026-12-18:bybit-commercial-signals`, valid through
`2027-01-09T00:00:00Z`. There was **no Binance commercial approval record**.
No permission row was created or changed by this work.

The existing Binance USD-M fallback belongs to the separate AI-origin worker.
It requires a valid stored commercial approval, SHADOW mode and sustained
primary failure; its result is explicitly `ANALYSIS_ONLY`. It cannot create an
executable lifecycle or restore Strategy+GPT public publication.

Supporting a future Binance public-signal fallback would require all of:

1. A genuine recorded commercial-use approval for the exact Binance USD-M
   source. Public API availability is not that approval.
2. An actual Strategy+GPT source selection path with separate Binance candle
   windows, complete required frames and a source-matching GPT review. A Bybit
   review cannot silently approve a Binance candidate.
3. Fresh validated native Binance contract/book evidence, lot and tick filters,
   funding interval and a documented fee/slippage/funding policy. The SQL
   `strategy_gpt_admission_valid` authority currently permits only Bybit or the
   explicitly configured Forex feed; it must independently validate Binance
   economics before accepting a new source.
4. Source-bound publication and monitoring that retain Binance provenance,
   quote currency and contract throughout the immutable plan's life.
5. Separate account authorization before any account follows the signal. The
   owner demo mirror currently requires an exact Bybit source and was not
   broadened. Native Bybit execution evidence and protective-order checks cannot
   be inferred from Binance candles.

No extra exchange, proxy, free-feed relay, paid service, new commercial approval,
account permission or trade replay was introduced in this change.

## Focused validation

Regression coverage includes the real Strategy+GPT publication, exact native
projection and GPT context path after primary 503 or transport failure; late
fresh-quote failover; concurrent primary failures; rate-limit races and persisted
cooldown; native Gold identity; corrupt cache repair; gaps and frame isolation;
unchanged private-demo restrictions; four-frame context; and separate AI-origin
discovery. Test doubles exercise publication RPC calls but do not send messages,
make paid calls or place orders.

Run the selected tests with:

```sh
node --import tsx --test tests/aiPolicy/bybitBackup.test.ts tests/aiPolicy/rollingMarket.test.ts tests/aiPolicy/strategyGptRuntime.test.ts tests/aiPolicy/bybitMarket.test.ts tests/aiPolicy/gptFirst.test.ts tests/aiPolicy/privateOwnerDemo.test.ts tests/aiPolicy/aiOpportunityMultiframe.test.ts
```

No migration or configuration mutation is required. Release the affected Edge
function dependency bundles and the matching source-status UI together through
the repository's normal release process.
