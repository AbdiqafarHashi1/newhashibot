# Final Signal Mode release

Four strategy/instrument pairs are eligible for ordinary customer publication. A fresh installation starts paused. The migration preserves any existing ETH switch. Admin provides 25 individual strategy controls. Eligibility applies only to the symbol and strategy version shown below. The research ended after the two declared rounds. [Frozen protocol](FINAL-PROTOCOL.md) · [Activation runbook](../../release1/DEPLOYMENT_RUNBOOK.md#integrated-signal-mode-activation)

## Customer catalogue

| Channel | Strategy and instrument | Track | Required market condition and management |
|---|---|---|---|
| Crypto VIP | ETHUSDT · Binance Spot daily trend, v1.0.0 | SWING | Long or cash. The native daily trend must qualify. A prospective 23:45 UTC watch can confirm at the next daily open. Initial 2 ATR stop, 3 ATR ratchet, regime exit at the next open. Entries expire at 00:16 UTC. |
| Crypto VIP | AAVEUSDT · H1 basis shock, v1.0.0 | INTRADAY | Spot/perpetual dislocation against signed spot buying or selling. A watch needs a directional next-hour close in the outer 45% of its range. Trade the USD-M perpetual. Four hourly ATRs of risk, one 2R target, 24-hour time exit. |
| Crypto VIP | DOGEUSDT · H1 spot breadth, v1.0.0 | INTRADAY | Spot momentum and taker flow lead the perpetual on the verified ten-asset ranking panel. Same next-hour confirmation, 4 ATR stop, full 2R target and 24-hour time exit. |
| Forex & Gold VIP | XAUUSD · H1 momentum, v1.0.0 | INTRADAY | The native dealer H1 momentum trigger supplies the side and stop. A closed-hour confirmation sets the entry zone, full 0.75R target and two-hour exit. New entries need a fresh, clear economic calendar. |

All three intraday contracts use a zone of ±0.35 initial R and a 16-minute exclusive entry deadline. ETH uses the same zone width around its daily open with a trailing exit. Watches that fail confirmation are cancelled. Perpetual and Gold rules can signal either side. The publication grade is ordinary. A++ has no entries.

The initial Crypto watchlist contains BTC, ETH, SOL, 1000PEPE, XRP, DOGE, SUI, ADA, AAVE, TAO, BNB, LINK, AVAX, LTC and BCH against USDT. The default budget is 15 liquid contracts. The Forex & Gold watchlist contains XAUUSD, EURUSD, GBPUSD, USDJPY, GBPJPY, AUDUSD, USDCAD, EURJPY, USDCHF, NZDUSD, EURGBP, AUDJPY and GBPCHF. XAGUSD is an optional addition for feed coverage.

## Immediate ordinary performance

PF is gross net-of-cost gains divided by absolute net-of-cost losses. One R is the original entry-to-stop distance. Frequency counts distinct admitted confirmations over every scheduled day. Win rate and expectancy use settled trades. Historical executions are modeled. No subscriber fill or delivered forward result is assumed.

| Strategy or customer portfolio | Days | Confirmed / closed | Net wins | Win rate | PF | Net R | R/close | Max closed drawdown | Confirmations/day |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ETHUSDT daily Spot, 2018–Sep 2026 | 3,195 | 62 / 60 | 25 | 41.7% | 2.42 | +30.01 | +0.500 | 3.25R | 0.019 |
| AAVEUSDT basis, six development blocks | 427 | 61 / 61 | 36 | 59.0% | 1.80 | +12.05 | +0.198 | 4.63R | 0.143 |
| DOGEUSDT breadth, same six blocks | 427 | 201 / 201 | 106 | 52.7% | 1.36 | +21.01 | +0.105 | 6.92R | 0.471 |
| **Crypto VIP, Jan–Sep 2026 shared dates** | **273** | **168 / 167** | **91** | **54.5%** | **1.51** | **+23.12** | **+0.138** | **4.22R** | **0.615** |
| **XAUUSD H1 / Forex & Gold VIP, six blocks** | **147 weekdays** | **123 / 112** | **56** | **50.0%** | **1.21** | **+3.80** | **+0.034** | **2.20R** | **0.837** |

The shared Crypto book admitted 39 AAVE, 128 DOGE and one ETH setup. The ETH position remained open at the end of the common period. The admission cohort includes only new entries within the shared window. Futures use the existing single-symbol occupancy, simultaneous-direction arbitration and original flat block starts. The two hourly rules on all six blocks settled 262 trades, 142 wins, PF 1.45 and +33.06R. The three-rule shared portfolio settled 0.612 trades per calendar day. Gold settled 0.762 per weekday. Both customer portfolios had zero days with five confirmations. [All strategy and portfolio statistics](final-portfolios.json) · [Customer trade ledger and arrival outcomes](final-customer-fills.json.gz)

The named AAVE and DOGE scopes first emerged from earlier work on the same development history. The final review fixed those choices before comparing the earlier blocks with January–October 2026. Both had positive immediate expectancy in each of six blocks. AAVE earned +4.93R early and +7.12R later. DOGE earned +2.06R early and +18.95R later. Multi-period agreement supports limited, symbol-specific publication. The final holdouts remain reserved.

Gold earned +3.70R on its first 49 closes and **+0.10R on 63 later closes** (PF 1.01). January, February, April and July 2026 lost money. Of 123 confirmations, 95 timed out after entry, 14 reached the target and three stopped. Four had no arrival quote and seven had unresolved quote gaps. A clear historical news calendar was assumed. Gold is the least profitable customer rule and its measured margin is small. [Early comparisons](final-recovery-screen.json) · [Chronological follow-through and losing blocks](final-recovery-validate.json)

## Delays, costs and losing months

| Customer scope | PF at 5 min | PF at 15 min | PF at 5 min adverse | PF at 15 min adverse | Net R / max DD at 15 min adverse | Losing settlement months at immediate ordinary |
|---|---:|---:|---:|---:|---:|---:|
| ETH Spot | 2.41 | 2.40 | 2.35 | 2.34 | +28.81 / 3.70 | 19, worst −1.85R |
| AAVE basis | 1.82 | 1.75 | 1.66 | 1.59 | +9.52 / 4.47 | 3, worst −1.05R |
| DOGE breadth | 1.35 | 1.40 | 1.20 | 1.25 | +14.87 / 7.74 | 4, worst −0.88R |
| Crypto shared book | 1.48 | 1.53 | 1.31 | 1.36 | +17.13 / 5.90 | 2, May and August |
| Gold H1 / Forex & Gold | 1.28 | 1.11 | 1.26 | 1.09 | +1.40 / 3.06 | 4, worst −1.10R |

Ordinary Spot costs 26 bps round trip. The adverse case costs 39 bps. Futures cost 8 and 15 bps per side respectively on traded notionals plus signed funding. Gold uses recorded dealer BID/ASK ticks, USD 3.50/5 commission per lot per side, USD 0.02/0.05 slippage per ounce per side, and a rollover reserve. New currency studies use observed BID/ASK, 0.5/1.5 bps slippage per side, commission and rollover. New scalp research resolves ambiguous five-minute bars stop first. Missing paths and artificial terminal liquidations stay outside realized PF. Gold and perpetual live chart references use their published observation conventions. Subscriber fills can differ. [Native Spot parity](spot-parity.json) · [Costs, gap states and monthly results](final-portfolios.json)

## Private and disabled strategies

| Candidate | Ordinary immediate evidence | Disposition |
|---|---|---|
| SOLUSDT H4 continuation · SWING | 20 wins / 43 closes, PF 1.68, +0.335R/close, 0.108 confirmations/day. Early −3.57R, later +17.96R. | Private. Keep the original six-day time limit. |
| SOLUSDT M15 EMA pullback · SCALP | May +6.20R, June −4.84R. Across the two months, 62/121 wins (51.2%), PF 1.04, +0.011R/close. All three June variants lost. | Private baseline for forward observation. Advance watch, next-quarter reclaim, 1.25R full target and 60-minute exit. |
| BTC/ETH/SOL M15 EMA scalp panel | 79/157 wins, PF 0.93 and −3.59R on the pooled May screen. BTC alone had PF 0.35. ETH’s baseline lost 9.55R across May and June. | The broader panel is disabled. |
| GBPUSD and USDJPY H1 structural pullback · INTRADAY | GBPUSD 12/18 wins, PF 1.43, +0.125R/close, 0.24 confirmations/weekday. USDJPY 8/12 wins, PF 1.78, +0.144R/close, 0.16/weekday. Later losses were −0.16R and −0.23R respectively. | Private on both pairs. Ordered dealer history priced the executable side. The connected private implementation records the broker BID chart, uses its normal admission rules and measures that difference prospectively. |
| USDJPY M15 trend scalp · SCALP | A close through the watch extreme won the February comparison. March produced 6/17 wins, PF 0.45 and −4.65R. GBPUSD lost its first screen. | Rejected for customers and disabled. |
| GBPUSD/USDJPY H4 channel · SWING | Five confirmations on 42 weekdays. Two settled wins, +0.39R, three unresolved. PF undefined. The new H4-aligned hourly retest had no confirmed early setups. | Existing H4 channel private. New hourly retest disabled. |
| Gold M30 range rotation · INTRADAY | 7/14 wins, PF 1.30, +0.142R/close, 0.253 confirmations/weekday. Early −1.70R, later +3.69R on three closes. | Private. The original XAUUSD M5 pullback remains a private scalp diagnostic. Its separate two-block integrated control lost 3.50R. |
| BTC daily Spot and BNB/SOL/XRP alt relative strength | BTC lost in its recent stage. The prior relative-strength sleeve returned PF 1.38 over 132 closes with a modeled funding reserve. | Private with the original venues and exits. |

The two existing hourly families plus SOL H4 on their named futures symbols settled 305 of 308 confirmations over 427 dates, with 162 wins, PF 1.50 and +47.44R. SOL’s early losses remain in this comparison. The previously tested mixed Gold portfolio settled 47 of 49 immediate entries on the additional two blocks, with 22 wins, PF 0.76 and −4.25R. The previous failed compression, band and session controls retain their disabled or private catalogue statuses. EURGBP H4 failed breakout has only one settled historical example. [Earlier integrated private portfolios](RESULTS.md) · [Immediate mixed Gold book](gold-scanner-books.json)

The new rules used the actual strategy callbacks and scanner admissions. The scalp varied its midpoint or watch-extreme confirmation, payoff and holding limit. Only USDJPY cleared calibration. Its selected 1.5R, 60-minute variant was frozen before the March evaluation. The remaining July Crypto dates were unnecessary after all three June variations lost on each nominated coin. The currency swing failed its early participation test. No additional discovery followed. [Round 1](final-retest-screen.json) · [Round 2 selection](final-retest-calibrate.json) · [Selected validation](final-retest-validate.json)

## Delivery and verification

The scanner and database both enforce the release version and symbol. Admin can narrow instruments, pause new publications or enable eligible private observations. Active delivered plans continue to their reference exits after a pause. The VIP Telegram and customer surfaces carry direction, track, entry zone, expiry, stop and the strategy's full target or trail. Free masks levels. A published loss follows the original audience's acknowledged parent. Admin monitoring reports modeled reference R separately from acknowledged customer delivery counts.

The hourly perpetual chart reference deducts the modeled 8 bps per side. The historical trade ledger also prices signed funding. Monthly results use the UTC settlement time. The common Crypto portfolio uses the original futures scanner's Nairobi calendar for admissions.

Existing watchlist editorials carry verified Spot market direction and the previous 20 daily support/resistance levels for BTC, ETH and SOL. A price reclaim backed by majority spot taker buying can generate an accumulation watch. Forex editorials use fresh owner-feed hours on the thirteen-instrument watchlist. Factual levels appear in their own dashboard sections after a paid Telegram acknowledgement. They never enter confirmation, P&L or frequency totals.

For reproduction, use Node 24, the locked project dependencies and the previous integration's nine cached USD-M five-minute archives. The existing cache restoration script verifies their published hashes. The dealer bid/ask bar sources and the trade receipts are already in the repository.

```sh
node --import tsx scripts/research/integrated-signal-mode/final-retest.ts screen
node --import tsx scripts/research/integrated-signal-mode/final-retest.ts calibrate
node --import tsx scripts/research/integrated-signal-mode/final-retest.ts validate
python scripts/research/integrated-signal-mode/final_portfolios.py
npm run test:signal-mode
npm run test:release1-browser
npm run build
```

The additive migration preserves the existing strategy switches, data and receipts. The release requires owner activation and transport rehearsal before live publication. [Migration](../../../supabase/migrations/20261211061000_final_signal_release.sql) · [Deployment runbook](../../release1/DEPLOYMENT_RUNBOOK.md#integrated-signal-mode-activation)
