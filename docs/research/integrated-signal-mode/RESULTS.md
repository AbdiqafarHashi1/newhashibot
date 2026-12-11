# Signal Mode release 1.0.0

The initial review below records the five-minute subscriber study. The final two-round review updated ordinary publication eligibility on this branch. [Current release, portfolios and instrument scopes](FINAL-RELEASE.md)

**ETHUSDT daily spot trend is eligible for ordinary Crypto VIP publication. Forex & Gold has no customer-eligible strategy in this release.** Both channels start paused. The release contains 21 versioned catalogue entries, including rejected rules with their evidence. Five actionable entries per channel per day remains a commercial target. The supported customer strategy historically closed about seven times a year.

## Customer release

| Binance Spot · ETHUSDT long or cash | Natural closes | Ordinary PF | Net R |
|---|---:|---:|---:|
| Development, 2018–2021 | 27 | 3.24 | +23.76 |
| Validation, 2022–2024 | 22 | 1.47 | +3.43 |
| Recent extension, Jan 2025–Sep 2026 | 11 | 1.83 | +2.65 |
| **Five-minute subscriber, 26 bps round trip** | **60** | **2.41** | **+29.84** |

ETH won 25 of 60 natural closes (41.7%), with expectancy +0.497R and maximum closed drawdown 3.39R. Nineteen settlement months lost money. March 2020 was worst at −1.81R. Two ETH positions remained open at their stage boundaries. The BTC control had PF 2.71 pooled, but its most recent 12 closes lost 1.78R at PF 0.66. BTC stays private. R is the initial reference entry-to-stop distance. The sample uses previously observed development histories and modeled subscriber fills. [Ordinary, delayed and adverse results by symbol, stage and month](spot-delay.json)

| ETH execution | PF | Net R | Closed drawdown R |
|---|---:|---:|---:|
| Immediate, 26 bps | 2.42 | +30.01 | 3.25 |
| Five minutes, 39 bps | 2.35 | +29.13 | 3.54 |
| Fifteen minutes, 26 bps | 2.40 | +29.52 | 3.55 |
| Fifteen minutes, 39 bps | 2.34 | +28.81 | 3.70 |

The integrated scanner reproduced every one of the 129 original BTC and ETH entries and initial stops, plus all 125 natural exit prices, reasons and dates. Four artificial stage-end liquidations were censored. The subscriber replay used 166 vendor-checked Spot M5 archives. For delayed manual regime exits it charged the worst observed low through arrival. Historical bar prices cannot establish any customer's fill. [Native price and lifecycle parity](spot-parity.json) · [Recorded arrival bars and archive hashes](spot-arrival-bars.json.gz)

The ETH swing enters at the native daily open while the zone remains actionable. Its initial stop is two ATR below the signal close. The protective stop ratchets up to the previous daily close minus three ATR, and a regime reversal exits at the next native open. The optional 23:45 UTC watch uses the last completed spot quarter and the exact closing threshold. The next daily observation confirms or cancels it. The entry window closes at 00:16 UTC. The plan has no fixed targets and carries no A++ grade.

## Private Crypto research

January–October 2026 comprises 304 dates. The frozen ten-contract panel supplies breadth ranks even when an administrator narrows the traded symbols. Each portfolio resolves occupied symbols, simultaneous entries and opposing directions before counting fills. Ordinary execution charges 8 bps per side on actual entry and exit notionals plus signed funding. Adverse execution charges 15 bps per side.

| Portfolio or standalone | Five-minute closes | Closes/day | PF | Net R | DD R | Fifteen-minute ordinary PF | Five-minute adverse PF |
|---|---:|---:|---:|---:|---:|---:|---:|
| H1 basis shock | 380 | 1.25 | 1.12 | +12.61 | 11.85 | 1.14 | 1.01 |
| H1 spot breadth | 1,501 | 4.94 | 1.02 | +10.96 | 26.92 | 1.04 | 0.90 |
| H4 swing continuation | 100 | 0.33 | 1.20 | +11.90 | 20.54 | 1.22 | 1.12 |
| Hourly pair | 1,601 | 5.27 | 1.05 | +25.04 | 31.09 | 1.06 | 0.93 |
| Hourly pair plus H4 swing | 1,573 | 5.17 | 1.07 | +36.98 | 35.53 | 1.09 | 0.95 |

The three-rule portfolio reached five fills on 196 of 304 dates. It lost money in April, May, July and October. Its fifteen-minute adverse result was −18.07R. Basis on AAVEUSDT and breadth on DOGEUSDT had positive ordinary totals in each of the six archived blocks. These instrument choices emerged from inspecting the ten-symbol results and are the first private forward candidates. SOLUSDT H4 produced PF 2.38 over 30 recent closes, alongside losses in its earlier discovery, December and winter blocks. Keep the six-day swing exit. [All admissions, arm totals, losing months and symbol-block comparisons](crypto-portfolios.json)

The original daily spot and alt relative-strength portfolio closed 152 trades at PF 1.33 with two open. It averaged 0.254 entries/day, with 479 quiet days out of 607. The relative-strength sleeve closed 132 at PF 1.38. Preserve the original BNBUSDT, SOLUSDT and XRPUSDT rules with native USD-M prices and their BTC reference. Its modeled funding reserve and untested subscriber delay keep it private. The combined sample used a different calendar and admission policy from the hourly study. [Original combined release evidence](../daily-connected/README.md)

## Private Forex & Gold research

Gold uses ordered dealer BID/ASK quotes for subscriber economics, including spread, commissions, adverse slippage and rollover. A strategy triggered on the BID chart can settle differently for a delayed subscriber. Gold M5 pullback and band re-entry are scalps based on their observed holding times. Hourly Gold momentum usually held to its two-hour limit. The H4 currency channel is a swing. Archived calendar clearance was assumed. The connected scanner requires a fresh economic calendar.

| Candidate or book | Five-minute closes | PF | Net R | DD R | Fifteen-minute ordinary PF | Five-minute adverse PF |
|---|---:|---:|---:|---:|---:|---:|
| XAUUSD H1 momentum, six blocks | 110 | 1.28 | +4.66 | 2.10 | 1.11 | 1.26 |
| XAUUSD M30 rotation, Feb–May shared dates | 11 | 1.60 | +2.66 | 4.45 | 1.71 | 1.58 |
| H1 plus M30, shared dates and full-horizon reservation | 74 | 1.67 | +8.15 | 2.61 | 1.60 | 1.65 |
| XAUUSD M5 pullback, archived rule over 112 weekdays | 164 | 1.006 | +0.37 | 7.95 | 1.12 | 0.97 |
| XAUUSD M5 band re-entry, archived rule over 112 weekdays | 108 | 0.997 | −0.16 | 11.82 | 1.09 | 0.99 |

H1 settled 58 wins in 110 entries across 147 weekdays, or 0.75 per weekday. October 2025 added +0.47R and January 2026 added −0.70R. Those two additional blocks together lost money. The six-block fifteen-minute adverse result was +1.40R at PF 1.09. H1 lost in January, February, April and July 2026. The H1 and rotation comparison averaged 0.99 per weekday on 75 shared dates. It conservatively reserves XAUUSD until the announced time limit. [Six-block and shared-date comparisons](forex-portfolios.json) · [Archived M5 controls and monthly cost arms](../commercial-C-20261210/payoff-static.json)

The actual integrated five-minute scanner ran momentum, M5 pullback and M30 rotation together on the two restored blocks. It produced 49 confirmations, 36 settled five-minute entries, 18 net wins, PF 0.81, −2.21R and 3.70R drawdown. Both months lost money. The book including band re-entry produced 42 settled entries, PF 0.63 and −6.52R. The earlier three-Gold portfolio had earned +25.71R at PF 1.31 on 219 fills in 79 weekdays. It used a different rule mix. These newer books use the production admission path and separately price the admitted trades on ordered ticks. M5 pullback remains a private diagnostic. Band re-entry is rejected. [Integrated scanner books](gold-scanner-books.json) · [Trade-level receipts](gold-scanner-trades.json.gz) · [Original three-Gold book](../commercial-C-20261209/HANDOFF.md)

The earlier H1 currency structural pullback earned +6.06R in discovery and lost −9.61R in transfer. The GBPUSD RSI2 and USDJPY band pair lost −4.96R under fifteen-minute stress on its dated recheck. EURGBP H4 failed-breakout reversal has one settled example and is available privately. The inherited imbalance retest, opening breakout and recurring session-hour rules have rejected statuses. [Earlier FX strategy scorecard](../forex-vip-strategy-layer/RESULTS.md) · [Native recheck](../commercial-C-20261210/payoff-native.json)

## New scalp and swing rules

The fixed M15 compression break used a 1.5R target and a 45-minute time exit. The GBPUSD and USDJPY H4 channel used a 20-bar breakout, two-ATR stop, 2R target and 48-hour time exit. The tests ran the scanner's actual admission logic on nine verified USD-M M5 archives, three native M15 series and four dealer BID/ASK M5 archives. Every aligned Crypto M5 aggregate matched the independent M15 feed. Bar-level ambiguity charged the stop first. Missing open-market data stayed unresolved. A scheduled FX closure moves a time exit to the first observed reopening price.

| Mechanism | Five-minute closes | PF | Net R | DD R | Fifteen-minute ordinary PF | Five-minute adverse PF |
|---|---:|---:|---:|---:|---:|---:|
| Crypto M15 compression, BTC/ETH/SOL | 1,627 | 0.26 | −567.10 | 567.74 | 0.22 | 0.10 |
| FX M15 compression, GBPUSD/USDJPY | 234 | 0.40 | −49.60 | 51.12 | 0.35 | 0.15 |
| FX H4 channel | 2 | Undefined | +0.31 | 0.00 | Undefined | Undefined |
| FX M15 and H4 combined | 222 | 0.40 | −46.09 | 47.61 | 0.34 | 0.15 |

Both scalps are rejected. Their high throughput came with negative expectancy in every tested month. The currency H4 swing had two winners and three unresolved paths, leaving too little evidence to publish. The private catalogue preserves it for forward observation. The complete reports include counts, slippage and funding assumptions, per-symbol sensitivities, losing months, drawdown, unfilled entries and gaps. [Practical tests](practical.json) · [USD-M M5 source checksums](perp-arrival-sources.json)

## Reproduction

From the repository root, install the locked Node dependencies and the existing research Python dependencies. The scanner replays use Node 24, Python, NumPy and pandas.

```sh
python scripts/research/integrated-signal-mode/portfolios.py
python scripts/research/integrated-signal-mode/spot_delay.py
python scripts/research/integrated-signal-mode/spot_daily_sources.py
node --import tsx scripts/research/integrated-signal-mode/spot_parity.ts
python scripts/research/integrated-signal-mode/perp_m5.py
node --import tsx scripts/research/integrated-signal-mode/practical.ts
python scripts/research/integrated-signal-mode/gold_transfer.py --restore
python scripts/research/integrated-signal-mode/gold_books.py
```

The acquisition scripts access public market archives. The checked-in spot arrival tape supports offline reproduction. Adding `--restore` to `spot_delay.py` verifies its vendor archives again. The final holdouts remain reserved. [Frozen review](PROTOCOL.md)
