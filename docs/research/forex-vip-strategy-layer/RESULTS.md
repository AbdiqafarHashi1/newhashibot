# Forex & Gold VIP Signal Mode qualification

**Release stays on hold.** Hourly Gold momentum was the only standalone to pass the first two economic screens. With the actual scanner's watch, occupancy and cooldown rules, it produced 90 settled subscriber simulations over 112 weekdays. There were 47 net wins (52.2%), PF 1.35 and +4.89R, or +0.054R per settled entry. No day reached four fills. The April–May transfer block lost 0.09R at PF 0.99. The independently qualified A++ roster is empty. [Machine-readable scorecard](scorecard.json)

## Combined scanner performance

Only the hourly Gold rule earned inclusion. Each entry below uses the first executable dealer quote five minutes after a modeled receipt at confirmation. A win includes all modeled execution costs. One R is the original reference entry-to-stop distance. “Plans” counts distinct scanner confirmations before testing whether a subscriber could enter and settle. [Frozen selection and cost rules](PROTOCOL.md) · [Frozen continuation](FOLLOWUP.md)

| Development dates in 2026 | Weekdays | Plans | Net wins / settled | Wins | Fills/day | PF | Net R | R/fill |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Feb 9–Mar 31 | 37 | 30 | 17 / 28 | 60.7% | 0.76 | 3.24 | +4.40 | +0.157 |
| Apr 8–May 29 | 38 | 42 | 18 / 37 | 48.6% | 0.97 | 0.99 | −0.09 | −0.003 |
| Jun 8–30 | 17 | 10 | 7 / 10 | 70.0% | 0.59 | 1.81 | +1.15 | +0.115 |
| Jul 6–31 | 20 | 18 | 5 / 15 | 33.3% | 0.75 | 0.84 | −0.56 | −0.038 |
| **All four blocks** | **112** | **100** | **47 / 90** | **52.2%** | **0.80** | **1.35** | **+4.89** | **+0.054** |

Of 100 plans, six had an unresolved quote gap, three lacked an arrival quote and one arrived outside its entry zone. Of the 90 settled fills, 13 reached the target, three hit the stop and 74 exited at the scheduled time. The longest run of net losses was seven. Mean net win was +0.401R and mean net loss was −0.324R. The scorecard includes the monthly, session and symbol breakdowns. July's loss is included in the pooled result.

### Execution sensitivity on the same 100 plans

| Execution | Net wins / settled | Win rate | PF | Net R |
|---|---:|---:|---:|---:|
| Ordinary, immediate | 46 / 91 | 50.5% | 1.32 | +4.49 |
| **Ordinary, five minutes** | **47 / 90** | **52.2%** | **1.35** | **+4.89** |
| Ordinary, fifteen minutes | 42 / 87 | 48.3% | 1.17 | +2.20 |
| Adverse, five minutes | 47 / 90 | 52.2% | 1.33 | +4.69 |
| Adverse, fifteen minutes | 42 / 87 | 48.3% | 1.15 | +2.00 |

At fifteen minutes under adverse execution, the scanner returned +4.15R in discovery, −1.71R in transfer, +0.53R in June and −0.97R in July. Ordinary execution uses recorded BID/ASK spreads, USD 3.50 commission per lot per side and adverse slippage of 0.5 bp per FX side or USD 0.02 per Gold ounce per side. The adverse model uses USD 5, 1.5 bp and USD 0.05 respectively. Both charge a New York rollover reserve when crossed, including the Wednesday multiplier. Commissions on crosses use dated quote-currency conversion. Entries outside the zone, pre-entry barriers and gaps remain visible in the ledger. No Prop loss limits, sizing targets or monthly-profit veto enter the grade.

## Standalone evidence before selection

Each table cell gives **net wins / settled fills, PF and net R** at ordinary five-minute arrival, after grouping concurrent currency exposures. All new rules have one fixed geometry and directional symmetry. FX covers EURUSD, GBPUSD, USDJPY, USDCAD, USDCHF, AUDUSD, NZDUSD, EURGBP, EURJPY, GBPJPY, AUDJPY and GBPCHF. The new session rules use Tokyo, London and New York local time, including daylight-saving changes. Silver is an optional scanner instrument and was outside this replay.

| Mechanism and scope | Feb–Mar | Apr–May |
|---|---|---|
| M15 first retest of an H1 imbalance with H4 trend, FX | 8/18 · 0.95 · −0.32 | 10/28 · 0.34 · −11.66 |
| Same rule, Gold | 1/5 · 0.11 · −2.44 | 1/2 · 0.41 · −0.53 |
| M30 rotation from overlapping H4 ranges, FX | 27/62 · 0.65 · −13.24 | 17/62 · 0.27 · −35.72 |
| Same rule, Gold | 4/9 · 1.03 · +0.15 | 2/2 · undefined · +2.51 |
| H1 session-opening breakout and continuation, FX | 3/9 · 0.61 · −2.04 | 3/14 · 0.18 · −7.06 |
| Same rule, Gold | 0/0 | 0/0 |
| H4 failed breakout and recovery, FX | 0/0 | 1/1 · undefined · +0.34 |
| Same rule, Gold | 0/0 | 0/0 |
| M30 recurring session-hour direction, FX | 66/175 · 0.39 · −39.37 | 74/198 · 0.49 · −37.52 |
| Existing H1 structural pullback with 0.75R target, FX | 29/48 · 1.53 · +6.06 | 33/70 · 0.65 · −9.61 |
| Existing H1 Gold momentum at source | 19/31 · 3.38 · +5.02 | 23/43 · 1.22 · +1.55 |

The session-hour rule cleared four fills on 32 of 38 transfer weekdays and five on 25, averaging 5.21. Its 74 net wins on 198 fills and −37.52R ruled it out. The original five-strategy portfolio had also reached the frequency goal on its 35-day replication. It averaged 4.54 fills per weekday, with 63 wins on 159 fills, PF 0.60 and −30.95R on ordinary costs. Its adverse fifteen-minute result was −35.15R. Neither portfolio justified a market-condition selector. [Prior combined replay](../commercial-C-20261210/payoff-replication.json)

Four previously frozen standalone controls were rescored on their existing 112-day ordered paths under the ordinary model. The H1 FX pullback at 1.5R returned −29.68R on 189 fills (PF 0.68). Gold M5 band re-entry returned −0.16R on 108 (PF 1.00), Gold M5 pullback +0.37R on 164 (PF 1.01) and Gold M15 dislocation −8.90R on 161 (PF 0.86). M5 was retained only for that historical comparison. [Original paths and scorecards](../commercial-C-20261210/payoff-static.json)

### Hourly Gold from source to scanner

The original Gold rule uses native hourly momentum, a two-ATR stop, a 0.75R target, an entry zone of ±0.35R valid for 16 minutes and a two-hour scheduled exit. Its ordinary source results were +5.02R, +1.55R, +1.20R and −1.03R in chronological order. The first two source blocks pooled to PF 1.72. Across all four it settled 104 of 115 in-window offers, 56 wins, PF 1.44 and +6.74R. The scanner allowed 100 plans after its watch and active-position rules. Summing the source and scanner would count overlapping opportunities twice.

The full native price history and the scanner's 240-bar view agreed on all 116 raw trigger timestamps, sides and entry prices. The largest difference in the recursive stop was under USD 0.000002 per ounce. One source offer fell at midnight on Saturday, May 23 in Nairobi and was outside the weekday cohort. The native convention retains partially observed hourly buckets. Two of its 116 trigger hours lacked at least one five-minute component. The scanner and subscriber replays retain their own bar-continuity and quote-path checks. [Discovery](discovery-gold-control.json.gz) · [Transfer](transfer-gold-control.json.gz) · [June](june-gold-control.json.gz) · [July](july-gold-control.json.gz)

The product's TypeScript subscriber engine independently repriced all 100 integrated confirmations on the same original ticks. Across 500 delay/cost scenarios, both engines agreed on all 445 settlements, all 55 exclusions, settled entry/exit milliseconds and net win classifications. The largest absolute net difference was 1.63 × 10⁻¹⁴R. Fifteen missing-arrival scenarios carry the broader DATA_GAP label in the product. Every one stayed unscored. [Subscriber parity receipt](subscriber-parity.json)

## Product behavior and evidence limits

The existing VIP scanner can evaluate the fixed rules, create conditional watches and confirmations, cancel invalid entries and track full-target, stop and scheduled BID-chart exits. A confirmation carries an immutable zone, stop, target, entry deadline and time exit through Telegram, the entitled customer view and the receipt-relative subscriber paper endpoint. Free selects the first eligible confirmation by Nairobi day and exposes masked direction and outcome. Queuing its result waits for acknowledgement of the matching preview. Published positions with a missing candle remain pending for contiguous backfill. The raw broker tape used for research differs from the aggregate BID chart used for public reference outcomes.

The investor-only MT5 data path records partial coverage by symbol and timeframe. A missing Silver, DXY or currency conversion holds its dependent observations. An incomplete feed cannot earn full core certification. M30 requires adjacent closed M15 bars. The new research catalogue requires explicit private shadow opt-in. Reviewed strategy/instrument eligibility also gates legacy alerts, new VIP confirmations and Free previews. The reviewed Forex/Gold release list is empty. [Scanner](../../../supabase/functions/_shared/vip-engine/runtime.ts) · [Release decisions](../../../supabase/functions/_shared/forex-vip-releases.ts) · [Outcome and entitlement migration](../../../supabase/migrations/20261210100000_forex_vip_entry_window.sql)

These are development simulations on 54 verified Exness Raw Spread symbol-month archives. The archive hashes and normalized minute hashes were checked, and fills were repriced on ordered original ticks. The historical price screen conditions on calendar clearance and modeled receipt at confirmation. Actual contemporaneous news clearance, Telegram delivery and subscriber fills are unknown. The running scanner requires real calendar evidence. The independent Mission F and disputed November windows remain sealed. The report supplies no realized customer return.

## Verification

The current study retains eight compressed ledgers with 1,641 plan records and 5,526 settled delay/cost cases before portfolio grouping. These records include separate source and scanner versions of Gold. The scorecard verifier recomputes geometry, timestamps and net cash flow for settled paths, then rebuilds the grouped results. The earlier 247-trial discovery verifier, seven standalone scorecards, 289-trial payoff audit and 103 prior adaptive-policy folds also passed. Historical implementation hashes are checked at the archived PR revision, and retained data receipts are checked against the working files.

All 116 targeted Node tests passed, including the authenticated paper endpoint and the separately run native PostgreSQL concurrency case. The Python research and MT5 suites passed 43 tests, and desktop and phone Chromium passed all four subscriber-view checks. The production web build, application type check and strict TypeScript check of the scanner, bridge input and subscriber code passed. The lifecycle tests use local PostgreSQL and injected transports. No broker or Telegram connection is required.

## Reproduction and next worker

From the repository root, verify the retained evidence without a broker connection or archive download. The verifier recomputes ordered-fill cash flows, exposure grouping, all five cost/delay scenarios, source nominations and the release decision. It also checks source-manifest and path hashes.

```sh
python scripts/research/commercial-c/signal_mode_study.py verify
```

To reproduce from raw inputs, use the existing verified cache or restore these named development archives with the repo's Python research dependencies and Node 24. Install the repository lockfile for the TypeScript adapter. Restore only missing pinned files. Each block is independent.

```sh
npm ci --no-audit --no-fund
python scripts/research/commercial-c/quotes.py --months 2026-02 2026-03 2026-04 2026-05 \
  --symbols EURUSD GBPUSD USDJPY USDCAD USDCHF AUDUSD NZDUSD EURGBP EURJPY GBPJPY AUDJPY GBPCHF XAUUSD
python scripts/research/commercial-c/signal_mode_gold.py restore
for block in discovery transfer; do
  python scripts/research/commercial-c/signal_mode_study.py "$block" || exit 1
  python scripts/research/commercial-c/signal_mode_study.py "$block" --followup || exit 1
done
for block in discovery transfer june july; do
  python scripts/research/commercial-c/signal_mode_gold.py "$block" || exit 1
done
python scripts/research/commercial-c/signal_mode_gold.py subscriber
python scripts/research/commercial-c/signal_mode_study.py verify
```

Continue on draft PR #289. Run the verifier before extending this study. Preserve the negative FX results and use the integrated Gold stream as the comparator for any genuinely different, prespecified hypothesis. The current evidence supports neither adaptive portfolio fitting nor an independent qualification run. Experimental releases stay disabled.
