# Purpose-built Hyro Instant intraday replay

**Decision.** Keep both engines in research. On a $25,000 account starting January 2025, all nine requested strategy/risk combinations hit Hyro's modeled 5% static loss floor and paid $0. The best pinned cash result came from a 15-minute retest variant. It paid $569.66 once on day 39.6, hit the floor on day 145.8, and finished $129.34 below Hyro's published $699 purchase fee for that size.

## Requested configurations

January 1, 2025 through November 30, 2026, or 699 days. Each row is a single independent $25,000 account. The win rate and consecutive losses use fully closed, net position outcomes, including partials, fees and funding. All nine rows had zero withdrawals and therefore $0 per 14 days and per month. All nine had −100% net fee ROI at each modeled fee.

| Strategy | Risk | Trades | Net win rate | Profit factor | Max loss streak | Days survived |
|---|---:|---:|---:|---:|---:|---:|
| I1 | 0.50% | 72 | 50.0% | 0.69 | 5 | 134.6 |
| I1 | 0.65% | 49 | 46.9% | 0.65 | 6 | 91.6 |
| I1 | 0.80% | 47 | 48.9% | 0.70 | 4 | 89.2 |
| I2 | 0.50% | 43 | 44.2% | 0.45 | 4 | 226.7 |
| I2 | 0.65% | 24 | 41.7% | 0.35 | 4 | 96.0 |
| I2 | 0.80% | 23 | 43.5% | 0.39 | 4 | 95.9 |
| I1 + I2 | 0.50% | 49 | 46.9% | 0.57 | 3 | 67.7 |
| I1 + I2 | 0.65% | 44 | 47.7% | 0.61 | 3 | 59.5 |
| I1 + I2 | 0.80% | 39 | 48.7% | 0.63 | 3 | 55.1 |

### What changed the outcome

At 0.65% risk the combined baseline averaged $94.94 per net winner and lost $141.68 per net loser. Those payoffs needed a 59.9% win rate to break even. The replay reached 47.7%. The 5% stop cut the pinned sample off after three consecutive losses. With firm termination disabled for diagnosis, the same costed combined strategy finished 497 positions at 51.3% wins, 0.63 profit factor and a nine-loss streak. Removing commission and slippage in that diagnostic raised profit factor to 1.17. It still recorded six consecutive losses. Execution friction consumed the small gross edge, and the apparent three-loss maximum was sensitive to the account cutoff.

| Matched research variant | Risk | Win rate | Profit factor | Max loss streak | Days alive | Payouts | Cash | Cash per 14 days | Cash per month |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 15-minute retest | 0.50% | 46.9% | 0.58 | 4 | 190.6 | 1 | $400.00 | $8.01 | $17.39 |
| 15-minute retest | 0.65% | 50.0% | 0.67 | 4 | 160.6 | 1 | $461.85 | $9.25 | $20.08 |
| 15-minute retest | 0.80% | 50.0% | 0.74 | 4 | 145.8 | 1 | $569.66 | $11.41 | $24.77 |
| Entry cost capped at 0.18R | 0.65% | 40.6% | 0.53 | 5 | 59.6 | 0 | $0 | $0 | $0 |
| Retest and 0.18R cost cap | 0.65% | 75.0% | 2.14 | 1 | 85.1 | 0 | $0 | $0 | $0 |
| Two UTC days off after 3 losses | 0.65% | 44.1% | 0.52 | 4 | 55.0 | 0 | $0 | $0 | $0 |
| Higher friction, 9 + 10 bps per fill | 0.65% | 50.0% | 0.53 | 3 | 54.4 | 0 | $0 | $0 | $0 |

- The retest requires a closed 15-minute rejection after a shallow pullback of 0.20–0.75R into the original setup. The next 15-minute open supplies the fill. It improved the account path on the pinned start and still delivered zero 365-day survivors at all three risks.
- The retest plus cost cap produced 75% on **four trades**. It expired under Hyro's 30-day activity rule and generated zero payouts across all 12 monthly starts.
- The favorable-first 15-minute sensitivity at 0.65% produced 0.57 profit factor and zero cash. Additional VWAP confirmation and the I2 closer-mean exit changed outcomes on some starts. They left the pinned combined result unchanged. Requiring three qualifying days again after each payout or requiring a green qualifying day also left pinned cash at zero.

### Other starts and modeled fees

- Calendar 2024 produced **zero payouts across all 30 account-rule variants**. Twenty-six hit the 5% floor and four expired for inactivity.
- The November 2026 end date yielded three complete survivors when starting independently in January 2026. They were the three I2 tiers and each produced $0. The cost gate produced one $400 withdrawal at each risk on that start and expired for inactivity around day 218.
- Each policy was also run from 12 monthly 2025 purchase dates, each observed for 365 days. Across the original nine configurations, **13/108** paths survived, **3/108** paid anything and **0/108** recovered $699. These are overlapping windows and are reported as replay counts.
- The retest at 0.80% paid in **2/12** starts and survived the year in **0/12**. Mean cash was $92.00 and median cash was $0. Mean fee ROI for $169, $350 and $699 was **−45.6%, −73.7%, and −86.8%**. On the single pinned start the corresponding results were **+237.1%, +62.8%, and −18.5%**.
- The 0.80% cost gate had the highest mean cash across the rolling replay at **$233.33**, with **5/12** receiving cash, **2/12** surviving and **2/12** recovering $699. Its median cash was $0. Mean fee ROI for $169, $350 and $699 was **+38.1%, −33.3%, and −66.6%**. This variant paid $0 on the pinned start.
- The requested $169–$350 fees are sensitivity inputs on a $25,000 replay. Hyro's published fees were **$169 for $5,000**, **$319 for $10,000** and **$699 for $25,000**. Net ROI is (80% trader cash − upfront fee) divided by upfront fee. [Hyro Instant program and pricing](https://www.hyrotrader.com/blog/hyrotrader-crypto-instant-funding/)

## Implemented rules and execution assumptions

**I1.** Take a 1H EMA(20) touch/rejection aligned to the most recent closed 4H close against EMA(50) and ADX(14) ≥20. Use 1H Wilder RSI(14) of 42–62 for either direction and volume above 1.2× the previous 20 completed hourly volumes. A strong candle has a directional body of at least half its range and closes within the final quartile of that range in the intended direction. Use a 1.2× ATR(14) stop, close 75% at 0.85R, then move the remainder to the actual entry price with its normal costs and target 1.50R. Test UTC session VWAP as a separate alignment check. VWAP uses volume-weighted hourly typical prices from UTC midnight.

**I2.** Long only as specified. Require the prior hourly low to pierce the lower 20-period, 2.2-standard-deviation Bollinger band with RSI <28, then a bullish hourly close inside the band and most recently closed 4H ADX <22. Use a 1.3× ATR stop, close 80% at 0.80R, and target the 1H signal-time SMA(20) for the runner with the stop at entry. Reject a trade if the SMA is behind the executable entry or at/before TP1. The separate `MEAN-FIRST` test exits the whole position at the SMA when the profitable SMA comes first.

**Account.** Both strategies flatten by 23:00 UTC. One position is permitted across the whole account. Simultaneous signals use I1 priority then the supplied symbol order. Entry sizing includes fees and slippage at a normal stop, and margin and entry notional are bounded by Hyro's published 25% and 2× initial balance limits using assumed 10× instrument leverage, with a separate 5× sensitivity. The 5% floor is $23,750 and stays fixed. Binding daily loss is 3% of initial capital below the UTC opening equity. An individual trade losing over 2% of initial capital after fees triggers a warning. The second occurrence ends the account. A position that gaps can exceed its planned risk. No trade for 30 days triggers modeled inactivity. The strategy flattens and locks the UTC day at −1.60% marked loss or +1.20% executable net profit. [Hyro risk rules](https://www.hyrotrader.com/faq/rules/what-are-the-risk-management-conditions-at-hyrotrader/) · [Hyro Instant program](https://www.hyrotrader.com/blog/hyrotrader-crypto-instant-funding/)

**Payout.** A qualifying UTC date needs one fully closed position with initial notional of at least 5% of initial capital and a gross price result in either direction of at least 1% of that position's notional. A date counts once. Partial exits aggregate by position. The public three-day requirement applies before the first payout. The target for this study is +2.00% after costs, with positions closed and an 80% split. Hyro publicly allows payouts from $25 after the split. The replay caps the reward debit at 5% of initial capital and models the account reset after each payout, with any excess separated from trader cash. An ablation requires three qualifying days every cycle. Provider processing times and KYC are outside the trade simulator. [Trading-day definition](https://www.hyrotrader.com/faq/evaluation-process/minimum-trading-days/) · [Payout terms](https://www.hyrotrader.com/blog/hyrotrader-crypto-instant-funding/)

## Data and reproducibility

- Binance USD-M BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT, BNBUSDT and DOGEUSDT. Strategy signals consume closed 1H and 4H bars resampled from 15-minute trade candles. Orders fill at the next available 15-minute open for entries and at modeled price crossings for exits. Commission is 6 bps taker and slippage is 5 bps adverse per fill in the main test. Historical variable funding applies to positions held into each funding time.
- Checksums verified 708 physical archives. The six missing observed mark quarters with hourly envelopes occurred in November 2023 during indicator warm-up. Their times and source checksums are retained. The 2024, 2025 and 2026 research windows end on UTC dates. December 2026 is outside the completed monthly files.
- Base intrabar path is adverse first, then favorable, then close. The mark and trade price along a segment are interpolated from their separate bars for the single open instrument. Both the order of extrema and mark/trade synchronization are modeled. Reported first-cash and breach timestamps have 15-minute resolution. The alternate path tests ordering sensitivity. Actual venue spread, price ladders and order latency require separate validation.
- All 34 modeled configurations and 360 rolling account paths are in the [compressed receipt](receipt.json.gz), [window summary](window-summary.csv), [purchase ledger](purchase-ledger.csv), [payout ledger](payout-ledger.csv) and [fee sensitivity](fee-sensitivity.csv). The uncensored and zero-cost runs are diagnostic. The first three risk tiers apply to the requested account rules. Later refinements reused the same market history, so their comparisons are exploratory.

From the isolated branch at base `169c6373fa79ad3ab2a30faf0d34be8777fe3175`, use Python 3.11+ and NumPy. Reuse the verified cache if present. Add `--download` to restore missing public Binance files and sidecars.

```sh
python3 scripts/research/mission1/hyro_instant_study.py
python3 scripts/research/mission1/hyro_instant_report.py
PYTHONPATH=scripts/research/mission1 python3 -m unittest test_hyro_instant test_crypto_prop_2step_campaign test_crypto_prop_multi_firm
(cd docs/research/hyro-instant-v2-20261209 && sha256sum -c SHA256SUMS)
```

Thirty-five targeted tests passed. An independent rerun produced a byte-identical compressed receipt. Each of the 136 fixed-window and 360 rolling receipts reconciles trader cash, day eligibility, notional and single-position chronology.
