# Shared data and holdouts

Use `python scripts/research/foundation/data.py` to emit the manifest as JSON Lines. Each record has the venue, instrument, market, data type, timeframe, UTC interval, SHA-256 and its byte representation, source URLs, local path or bundle member, source receipt, funding/spread availability, session assumptions and usage status. Archive and decompressed-row hashes identify different byte streams. A file may be previously researched even if the current worker has never downloaded it.

| Source and use | Availability and checks | Limits |
|---|---|---|
| Binance USD-M Cell 47 | 790 original H1 trade, mark and funding input references from the ten-coin receipt, including daily mark supplements. The data CLI restores one eligible object by pinned hash. Official archives publish CHECKSUM sidecars | Historical Binance marks proxy provider equity. Month-wide November 2026 ZIPs intersect a reservation. Keep those files closed. Historical tick/lot tiers, liquidation marks, fees and venue index composition need period-specific evidence. [Source receipt](../crypto-prop-ten-coin-20261208/RESULTS.md) · [Archive format](https://github.com/binance/binance-public-data) |
| Personal and VIP | Nine retained March–July 2025 4h/15m/funding payloads and 32 retained payloads in the November bundle. May–July preparation reads only the pinned contract-specification member when normalized specifications are absent. 201 original native 5m daily ZIPs support the previously scored November subset. Twelve Tardis L1 quote samples cover Binance and Bybit BTC/ETH on three dates | The 5m ZIPs cover relevant arrivals, not complete 24/7 service on all ten symbols. The exchange-specification snapshot is dated **November 27, 2026** and supplies a contract-filter scenario for earlier simulations. Preserve that assumption. Treating it as historical listing membership would introduce look-ahead. [Warmup/data index](../mission1-qualification-b-20261202/data-index.json) · [Quote sample](../personal-crypto-cost-calibration-20261205/RESULTS.md) |
| Dated Crypto universe | The May 25, 2025 historical constituent list supplied 35 names before the June 1, 00:00 UTC selection. Four fixed stablecoins were excluded. Of the remaining 31, 27 had verified complete May 31 Binance USD-M turnover. Rank those 27 and retain 25. Three volumes came from existing 15m inputs. Twenty-four new 1h archives matched exchange checksums. All 35 dispositions and quotes in USDT are retained | This is a single dated large-cap panel. Four archive lookups returned 404. That does not identify a delisting date. The two multiplier contracts are named explicitly. Hashes pin the bytes we received, while historical vendor revisions and the availability of next-day fills remain separate questions. [Roster and SHA-256s](dated-universe.json) · [Dated membership](https://coinmarketcap.com/historical/20250525/) |
| Exness Raw Spread | Four February/March 2026 GBPUSD/USDJPY monthly archive hashes and four retained 5m bid/ask payloads, from 6,984,130 ticks. September/October 2026 XAUUSD raw tick hashes are indexed. October contains 5,910,062 observations | OTC quotes are specific to the reference feed. Tick count is activity, historical swap and target-broker spreads differ. Gold and Forex have different session edges. [FX source and cost models](../mission1-forex-20261203/RESULTS.md) · [Gold source](../gold-context-september-20261127/summary.json) · [Broker archive](https://www.exness.com/tick-history/) |
| Additional inputs | Bybit V5 instruments, funding history, open interest and public trading archives support venue-specific follow-up. Binance mark/index klines support basis. Public aggregates or quotes can support flow once original timestamp semantics and executable sides are checked. Use BLS releases and release-time vintages for event studies | Latest instrument metadata cannot settle historical lot tiers. A finalized calendar or revised surprise cannot be an input before its original release. Obtain historical provider funding times, bid/ask/depth, OI resolution and event vintages before advancing any hypothesis that needs them. [Bybit V5](https://bybit-exchange.github.io/docs/v5/intro) · [Binance USD-M](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Exchange-Information) · [BLS calendar](https://www.bls.gov/schedule/) · [Vintage dates](https://fred.stlouisfed.org/docs/api/fred/series_vintagedates.html) |

### Point-in-time selection

For a multi-date campaign, repeat the historical constituent selection or maintain an effective-dated venue roster that includes expired contracts. Record when each listing or delisting first became knowable. At UTC midnight require the previous fully closed day of quote turnover, rank without current-day volume, break ties by immutable symbol, retain past failed constituents and trade only once an eligible price is actually observed. A missing observation on a known active roster makes that day's full ranking incomplete. Documented archive coverage can instead define a narrower observed panel, as in the June 1 pilot. Preserve the excluded rows and do not reuse that snapshot as a fixed universe for earlier years.

`universe.py` accepts a panel with `scope, as_of, roster_source, turnover_source, membership, turnover`. Membership events use `symbol, known_at, effective_at, status` in UTC milliseconds and `listed/delisted`. Turnover rows use `symbol, known_at, open, end, quote_volume_usdt`. The three-symbol offline example exercises missing-history and delisting rules. The larger dated pilot is reproducible via `dated_universe.py`. The 25 names are a Crypto VIP research roster. Prop eligibility and Personal sizing must be checked separately.

### Global use ledger

| Interval, UTC half-open | Disposition |
|---|---|
| March/April warmup and May–July 2025 Crypto, known 2025/2026 transfer periods, previously disclosed 2023/24 Prop comparisons, February/March 2026 FX, September/October Gold and November 1–26 Crypto | Used development, transfer or prior confirmation, as declared in the source receipts. They cannot supply new project-wide independent confirmation. Historical acquisition alone does not establish sample adequacy |
| 2026-11-27 to 2026-12-02 | **Embargo retained. November 27–30 overlaps the later ten-coin Prop campaign.** Its receipt contains 30 full November symbol/kind archive references and the paths run into December 1 UTC. December 1 has no independently certified nonuse. Do not relabel any part of this reserved block as pristine |
| 2026-12-03 to 2027-01-01 | **Sealed.** This foundation did not acquire or score these prices. Freeze candidates first and establish exclusive provenance before any future authorization to open it |

The inherited interval definitions remain authoritative. Every failed configuration, reusable feature file, warmup, forward label and near-duplicate archive counts as data access. Use one absolute `--store` / `--cache` directory for the worktrees on a machine. The ledger records reservations and development declarations before use under a filesystem lock. The same market cannot reserve an overlapping previously declared development interval. All-market reservations cover every declared market. The named legacy holds are blocked before touching data bytes. A new reservation checks indexed usage and the shared ledger. F must also review older off-index and remote-branch evidence before asserting independence. For separate machines, merge use declarations through a single coordinator before allocating ranges. Filesystem locks only coordinate processes sharing the same lock files. [Canonical embargoes](../mission1-20261202/qualification-b-protocol.json)

### Restore and acquisition

```sh
S=$(git rev-parse --path-format=absolute --git-common-dir)/hashibot-research
mkdir -p "$S"
python scripts/research/foundation/data.py > "$S/data.jsonl"
python scripts/research/foundation/data.py --cache "$S" --verify-retained
python scripts/research/foundation/data.py --cache "$S" --sha256 e7355e2775b88009c984db1783bb8ed6b5f24ede2b52bb764151b5722d6a5e42 --fetch
python scripts/research/foundation/dated_universe.py --cache "$S" > "$S/dated-universe.json"
cmp "$S/dated-universe.json" docs/research/commercial-foundation/dated-universe.json
python scripts/research/foundation/universe.py --cache "$S" --as-of 2025-06-01T00:00:00Z --count 2
```

New data users record a bounded range via `data.py --cache "$S" --claim development --market crypto --owner mission-A --start 2025-05-01T00:00:00Z --end 2025-08-01T00:00:00Z`. Replace its market and dates for other datasets. A reservation uses `--claim reserve`. Existing source bundles should be restored before requesting a remote archive. Downloaded objects become visible only after the pinned digest matches. Reuse the returned object path in a mission's own scratch input tree. Never bulk-run legacy downloads that overlap a sealed interval.

### Forex rollover decision

The existing strict path reproduced 2,173 of 3,541 GBPUSD M15 and 64 of 874 USDJPY H1 closes with a 100-bar prefix. Fifteen of the 16 dropped USDJPY hours and 11 of the 16 dropped GBPUSD buckets had only identified weekday rollover slots missing. Both disputed 5m slots actually contained quotes on 15/30 Monday–Thursday USDJPY rollovers. A blanket session exemption would discard known quotes. The March 8 Sunday reopen and holiday exceptions need their own effective-dated evidence.

The Exness public schedule widget limits its date picker to one month before the current date and a week forward. Its December help revision describes possible pauses at 21:00/22:00 UTC. It cannot classify individual February/March gaps or establish the relevant Raw Spread server's historical quote mode. The retained archive has no same-server native H1/M15 export. The frozen entry-function control on the strict history produced 53 GBPUSD proposals and two USDJPY proposals. The GBPUSD RSI2 requires 144 bars at its configured lookback, so 308 of the nominally warm GBPUSD closes still failed the entry function's history requirement. These proposals precede account or channel admission. Coverage gain established for the Exness feed is zero. [Broker schedule](https://get.exness.help/hc/en-us/articles/4405235684498-Instrument-trading-hours) · [Prior per-gap audit](../fx-session-audit/FINDINGS.md) · [Frozen control](forex-control.json)

The research-only native adapter reads actual broker BID chart bars as a separate series. It checks file hash, UTC frame boundaries, server, broker-symbol suffix, chart type, OHLC and positive observed tick counts. It compares all common complete buckets at the symbol's price precision and reports every disputed bucket against observed bid extremes. The native control uses the same production broker-family evaluator. Conflicting complete bars or missing native bars must be reported. A timestamped BID bar verifies its own chart history. It supplies neither an executable ask nor permission to classify an interval as closed.

```sh
node scripts/research/foundation/forex-native.mjs
node --test scripts/research/foundation/forex-native.test.mjs
```

On a separately authorized Exness Raw Spread demo terminal, the read-only exporter accepts the actual server and symbol suffix and returns the export digest. On the research host, use the exported file directly. No user/password is accepted or written by the exporter.

```sh
python scripts/research/foundation/export_mt5_rates.py --server "$SERVER" --broker-symbol "$BROKER_SYMBOL" --symbol USDJPY --output usdjpy-native.json
node scripts/research/foundation/forex-native.mjs --symbol USDJPY --server "$SERVER" --broker-symbol "$BROKER_SYMBOL" --native usdjpy-native.json --sha256 "$DIGEST"
```

Repeat with GBPUSD for M15. Require independent bid/ask data for fills and ordered intrabar touches. Only an effective-dated quote-session record or an adequately reconciled native feed can justify a later change to production aggregation. A different venue can support a separate broker study with its own costs, sessions and original identity. The FXCM sample repository limits its data to personal use. Its sample was excluded from this commercial research. [FXCM data terms](https://github.com/fxcm/MarketData)
