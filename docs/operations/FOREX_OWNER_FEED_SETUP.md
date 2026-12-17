# Dedicated owner Forex feed: scanner and real historical backtests

Use an ordinary Windows desktop/VPS that runs both your broker's MT5 terminal and this Python bridge. This is a separate owner data terminal, not a customer's execution account. This document covers the optional MT5 data route. The saved Signal Mode connection can alternatively use OANDA; see [FOREX_OWNER_SETUP.md](FOREX_OWNER_SETUP.md). The selected route retains its own source and freshness checks.

## Backend and admin setup

1. Restore the original Supabase project and deploy the checked migration/function release. Backend restoration is required before pairing the bridge; the VPS alone cannot replace it.
2. In Admin → MT5 → Accounts, add your own account with owner kind **System**, credential capability **Investor**, the real broker/server/login and its investor password. Leave execution disabled. An investor password reads market/account information without trading authority.
3. Use **Windows agent → Prepare and download agent** for that saved system/investor account. The private package supplies its scoped bridge token, IDs and scanner purpose. No manual token or environment-file entry is needed.
4. In Admin → MT5 → Settings → **Owner Forex scanner and backtest feed**, select that account, choose a feed identity and enable it. Customer execution terminals and master credentials are rejected. Enabling does not claim a working feed before observations arrive.
5. In Admin → Telegram → Signal Mode setup → Forex & Gold data connection, select that registered owner MT5 feed. Review the separate market and service controls before starting discovery. No Edge environment editing is needed.

## Windows runtime

Install your broker's 64-bit MT5 terminal and 64-bit Python 3.10 or newer. Extract the whole downloaded ZIP on that Windows host, open its `mt5-agent` directory and double-click `install.cmd`. Choose the actual `terminal64.exe` for this investor feed. Then open the terminal and double-click `start.cmd` to connect. Follow the included [agent README](../../mt5-agent/README.md) for optional startup at Windows sign-in.

The generated scanner-feed package contains no customer execution-account pairing and does not require a calendar chart. Account credentials are retrieved through the authenticated bridge; the configuration file does not contain the broker password or a Supabase service-role key. Its data-only purpose requires an investor credential, permits quote/history reads, skips customer execution-account snapshots and rejects every trade-changing command. This includes explicitly selected live investor feeds.

Arrange supervised startup in your Windows environment, including restoring the interactive MT5 terminal session after a reboot. Disconnecting RDP and signing the Windows user out are different actions: signing out can stop desktop applications. Verify a reboot and broker reconnect before relying on this machine. The daemon recovers individual snapshot/cloud/stage failures and retries terminal connections; supervision must also handle machine/process failure.

## Verify before relying on it

- Confirm the feed identity and latest heartbeat in MT5 Settings. The publisher sends EURUSD, GBPUSD, USDJPY, AUDUSD, USDCAD and XAUUSD for 5m, 15m, 1h and 4h. Broker suffixes are resolved from real symbol metadata.
- Confirm the scanner records `mt5_hashibridge` lineage for that dedicated feed. Missing/stale quotes stop Forex admission; customer accounts and metered provider fallback are not substituted.
- In Backtest Lab → Data acquisition, select the owner feed and request a small known date range first. Then request the desired larger historical window. The actual `FETCH_HISTORY` queue calls MT5 `copy_rates_range`; UTC dates, broker symbol, spread/volume and source provenance are retained.
- MT5/brokers limit available history. Set the terminal's chart-history capacity appropriately and allow history to download. A request for two years does not guarantee two years are available. Missing bars must remain a visible acquisition/coverage failure, never invented prices.
- Historical downloads can remain available while the market is closed and the quote feed is marked stale, provided the bridge is online. Live scanner admission still requires fresh quotes/candles.
- Test network loss, terminal restart and VPS reboot. Confirm stale state while disconnected and resumption with the same owner feed after reconnection.

The path removes a per-request Forex-data API credit dependency. It cannot promise uninterrupted delivery: market closures, broker maintenance, history retention, network/VPS failures and the original backend's availability still apply. No real Windows terminal, VPS, broker feed or historical download was connected during repository tests.

Reference: https://www.mql5.com/en/docs/python_metatrader5/mt5copyratesrange_py documents the UTC date requirements and terminal chart-history limits.

## Customer MT5 execution is separate

The owner investor feed never executes. Customer execution uses a separately bound Demo or Live account with master credentials. Live trade-changing operations also require the local `MT5_ALLOW_LIVE_EXECUTION` opt-in and current server account authority. Native TP1/runner management requires hedging; the verified AI `FULL_TARGET` path may use netting when current native evidence advertises that exact management capability. Gold Turbo retains its separate hedging, permission and lease requirements. Update the bridge together with its matching server release.

A single approved plan queues once. Where TP1/runner management is authorized, the total approved quantity is preserved across protected legs; each leg carries its SL and TP. The worker keeps its persistent command and management journals in the package's runtime directory. Retain those journals across restarts and deployments. An uncertain or incomplete entry requires reconciliation rather than repeating orders. Native account, server, environment and current permissions remain part of management checks.

Native TP1 deals, matched to the exact first position, allow the runner's SL to move to its observed entry. A stronger existing stop is retained. Missing protection is repaired; a protection incident lasting over 30 seconds requests closing that exact position. A close request or modification ACK does not prove the provider result. TP2 and ordinary stop/manual exits are classified separately from actual deal history. Windows terminal behavior, partial fills, outages and provider receipts still need connected demo certification before any release.

## Prop economic-calendar evidence

Prop's default policy blocks entries when economic-calendar evidence is unknown. Python's MT5 interface does not supply calendar events directly. The execution package includes the read-only `HashiCalendar.mq5` exporter and prepares it automatically when `install.cmd` runs: the helper matches the selected terminal's data folder, compiles with its MetaEditor, and verifies a fresh EX5 and compilation log. It preserves existing terminal settings, charts and attached exporters.

After installation, refresh MT5 **Navigator → Expert Advisors** and attach the exact **HashiBot → Calendar_… → HashiCalendar** named by the installer to **one new empty chart**. Keep it open. The exporter needs no trading or DLL permission. This native attachment is the remaining owner step; a startup script must not silently replace an EA on an existing chart or restart the terminal. The generated `MT5_NEWS_CONTEXT_PATH=AUTO` resolves the file using the connected terminal's native Common data folder and account login. No file copying, manual compilation, environment editing or SQL is required for normal setup.

The exporter queries the MT5 economic calendar in trade-server time, publishes a UTC observation time, covers USD/EUR/GBP/JPY/AUD/CAD/CHF, and conservatively blocks high-impact events within 30 minutes on either side. High-impact events without an exact time block conservatively for the queried day. A disconnected terminal, failed/partial calendar query, stale file or mismatched login/server cannot clear news risk. The bridge accepts clear status only from that account's complete fresh evidence. This is economic-calendar coverage, not a guarantee against unscheduled news or data outages. Market prices/candles continue to come directly from MT5.

These execution-account observations also supply broker-clock evidence where the selected Prop rules require it. They do not populate the scanner's separate calendar integration or replace its source requirements. Native compilation, actual calendar coverage and connected propagation still require verification on the owner's Windows terminal; offline installer tests use a compiler fixture and never certify a real broker session.

Official references: [MetaEditor external compiler](https://www.metatrader5.com/en/metaeditor/help/beginning/integration_ide), [terminal data folders and startup behavior](https://www.metatrader5.com/en/terminal/help/start_advanced/start), and [native terminal commondata_path](https://www.mql5.com/en/docs/python_metatrader5/mt5terminalinfo_py).
