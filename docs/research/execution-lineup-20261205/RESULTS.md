# Execution strategy coverage · 5 December 2026

Eight new entry engines share the canonical watcher, confirmation, account policy and provider dispatch path. Each uses closed bars from one source per stream, checks that its higher timeframe is current, and implements both directions. The watch catalogue keeps all eight disabled until a matching measured release and an enabled scanner configuration exist. Account strategy selection additionally requires a matching release and mode. Account start, provider truth, account risk, qualification and entitlement still govern every order.

| Mode | New scanner candidates | Current disposition |
| --- | --- | --- |
| Personal Crypto Standard | BTC/ETH daily channel breakout | Five raw setups in 52 warm symbol-days. The 4h pullback remains the existing reviewed demo starting point. The existing 4h continuation is separately release-gated. |
| Personal Crypto Aggressive | Daily breakout and BTC/ETH 15m VWAP trend pullback | One VWAP setup in 4,980 warm symbol-bars. |
| Personal Crypto Turbo | BTC/ETH five-minute first breakout retest | One setup in 14,776 warm symbol-bars. The observed rate leaves the fast participation objective open. |
| Personal Forex Standard and Aggressive | H1/M15 first trend pullback and M15 London failed breakout. The Standard preset starts with the trend candidate. | Two raw USDJPY trend setups and one GBPUSD London setup. EURUSD source coverage is pending. |
| Personal Forex Turbo | EURUSD five-minute London first pullback | Broker data needed for a costed comparison. |
| Personal Gold Standard and Aggressive | XAUUSD H1 trend pullback with fresh H1 DXY confirmation | Matched broker XAUUSD and DXY data needed. |
| Personal Gold Turbo | XAUUSD five-minute New York first pullback | Broker data needed. The current dedicated Gold Turbo runtime has its own separate account controls. |
| Prop Challenge and Funded | Forex trend and session candidates and DXY-confirmed Gold, with their existing Prop account policies | Candidate mode checks exclude the fast scalps. Challenge dispatch tested with injected provider responses. Funded requires an active profit cycle. |
| Prop Instant | Requires a supported named firm and instant program with an approved rules contract | The current persisted Prop modes cover Evaluation and Funded. |

The daily channel v1 uses a fixed 2.5R exit plan and a ten-bar maximum holding period. A trailing version has no release or provider evidence in this change.

## Reproduce the source screen

The [receipt](source-coverage.json) records raw evaluator triggers before confirmation, arbitration, costs, account filters and trade outcomes. July–October Binance USD-M daily data supplies warm-up for the November screen. November evaluation uses native BTC/ETH M5 and D1 files and the existing retained 15m-based series. February–March uses the retained GBPUSD and USDJPY broker candles. Only complete broker aggregations and contiguous warm-up segments enter the screen. The reserved December validation period remains unused.

Use the files and matching checksum sidecars recorded in the receipt. The archive location is `https://data.binance.vision/data/futures/um/monthly/klines/<SYMBOL>/<FRAME>/<NAME>`. [Binance archive format](https://github.com/binance/binance-public-data).

```sh
python3 scripts/research/vip-arbitration-retained-data.py > /tmp/hashibot-retained-execution.json
node --import tsx scripts/research/execution-lineup-smoke.ts \
  /tmp/hashibot-retained-execution.json /path/to/verified-binance-archives
```

The targeted suite passed 106 tests with one external PostgreSQL test skipped. It covers mirrored entries, stale/missing input rejection, release gates and scanner-to-dispatch fixtures for Binance, Bybit, MT5 Personal and MT5 Prop Challenge. Entry-engine, account-authorization and web type checks passed. All 39 Edge bundles passed.

## Next connected check

After the project is active, use the [connected demo runbook](../../launch/CONNECTED_DEMO_RUNBOOK.md) to apply pending migrations, deploy the updated functions and verify provider and scheduler configuration. Start with the reviewed demo lineup. Use separate Binance USD-M testnet, Bybit Demo and MT5 demo connections and record provider order IDs, verified protection and reconciliation after restart. Include a separately authorized MT5 Prop evaluation account and the Funded profit-cycle check. Verify VIP and redacted Free delivery in the appropriate test destinations before enabling customer publication.

Before a new candidate enters a lineup, compare its frozen release through the canonical costed replay across sufficient independent market periods, publish the exact scope and record connected demo behavior under the relevant account policy. Prioritize Crypto Turbo participation, missing EURUSD and Gold broker data, and the named Instant firm program. No release was promoted by this change.
