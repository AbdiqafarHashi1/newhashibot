# Mission1.2C — commercial edge development

**Objectives unchanged:** Standard5–10% monthly; Aggressive15–30%; VIP positive expectancy, competitive win rate and meaningful actionable frequency; Turbo separate. None of the new candidates in this worker passes the declared screen. Crypto is not declared commercially complete.

## New mechanisms and net results

Fixed$500 Aggressive research accounts,1% decision risk and10× leverage availability, unchanged account budgets. Same BTC/ETH/SOL scope across May–July2025 and November1–26,2026. Native15m closed bars, observed funding,5bps taker/side and3bps adverse spread/slippage/side base or10bps stress. Current filters/approximate liquidation remain limitations. These are known development/confirmation periods, not final holdouts.

| Fixed hypothesis | May–July base % | Stress % | Base trades | Base PF | November base % | Stress % | Base trades |
|---|---:|---:|---:|---:|---:|---:|---:|
| crypto.m1-market-expansion-15m-v1 | -23.69 | -24.33 | 127 | 0.62 | -24.82 | -24.95 | 75 |
| crypto.m1-auction-reclaim-15m-v1 | -6.34 | -10.12 | 37 | 0.58 | 0.65 | -0.46 | 8 |
| crypto.m1-compression-acceptance-15m-v1 | -19.13 | -23.54 | 101 | 0.63 | -8.00 | -17.43 | 90 |
| crypto.m1-funding-continuation-15m-v1 | -23.67 | -24.50 | 70 | 0.40 | -14.03 | -15.95 | 30 |

Mechanisms are fixed market-expansion rotation, separate-bar failed-auction reclaim, post-compression acceptance and post-settlement funding-aligned continuation. This is not the rejected volume-ignition rule or a threshold sweep. Stage1 required positive cash, basePF>=1.2, stressPF>1 and>=20 May–July decisions; **zero passers**. Failed models were not combined with swing just to manufacture activity, and no conditional10-asset expansion was run.

## Demonstrated failure diagnosis

| Mechanism | Gross trading cash $ | Net after costs $ | Target exits | Timeout exits | Stop exits |
|---|---:|---:|---:|---:|---:|
| crypto.m1-market-expansion-15m-v1 | -44.98 | -118.46 | 14 | 40 | 70 |
| crypto.m1-auction-reclaim-15m-v1 | -11.99 | -31.68 | 4 | 21 | 12 |
| crypto.m1-compression-acceptance-15m-v1 | -41.31 | -95.67 | 11 | 42 | 46 |
| crypto.m1-funding-continuation-15m-v1 | -75.19 | -118.33 | 5 | 24 | 41 |

All four are negative before commissions as well as after costs; gross already includes adverse execution prices. Late acceptance/breadth and funding alignment did not establish reliable follow-through over the frozen2–4h horizons. Reclaim had only4 targets and21 timeouts in37 decisions; widening its holding period would create a different strategy, not a measured fix. The November reclaim gain0.65% turns negative under stress and has8 trades; do not promote that cell. These results reject the operationalized rules, not entire market mechanisms or all intraday trading.

## Structurally different follow-up: two-leg relative value

A fifth family uses rolling prior7day log-price OLS, a positive-hedge/correlation/AR-coefficient gate,2.5z deviation entry,4z invalidation,0.5z convergence and24h maximum. It freezes entry parameters throughout each basket, uses next observed aligned opens, costs both legs and charges observed funding. The AR gate is a heuristic, not a formal cointegration/ADF certificate.

| Period | Pair | Cost | Baskets | Net fixed-notional cash $ | PF |
|---|---|---|---:|---:|---:|
| HISTORY | ETHUSDT / BTCUSDT | base | 29 | -28.47 | 0.23 |
| HISTORY | ETHUSDT / BTCUSDT | stress | 19 | -22.74 | 0.23 |
| HISTORY | SOLUSDT / BTCUSDT | base | 29 | -10.12 | 0.69 |
| HISTORY | SOLUSDT / BTCUSDT | stress | 21 | -16.46 | 0.40 |
| NOVEMBER | ETHUSDT / BTCUSDT | base | 14 | -14.02 | 0.09 |
| NOVEMBER | ETHUSDT / BTCUSDT | stress | 10 | -9.64 | 0.16 |
| NOVEMBER | SOLUSDT / BTCUSDT | base | 15 | -8.98 | 0.34 |
| NOVEMBER | SOLUSDT / BTCUSDT | stress | 11 | -9.96 | 0.26 |

Pair cash uses$100 first leg plus beta*$100 hedge, **not account return**. It omits broker volume/margin/partial-fill and intrabar joint-path qualification, so even a positive result could not be promoted. Both pairs fail both periods after costs; no account-sized paired execution or swing combination was justified. Overlapping pair baskets are not independent portfolio decisions.

Primary research context: [Fischer/Krauss/Deinert2019](https://www.mdpi.com/1911-8074/12/1/31) studies a40-asset learning-based relative-value portfolio, not our2-pair OLS model. [Figá-Talamanca/Focardi/Patacca2021](https://link.springer.com/article/10.1007/s10203-021-00318-x) studies dynamic-factor long/short behavior and stationarity dependence. [Sifat etal2019](https://research.monash.edu/en/publications/lead-lag-relationship-between-bitcoin-and-ethereum-evidence-from-/) cautions that observed lead-lag relations need not be easily tradable. These motivate testing a different family; their historical returns are not transferred to HashiBot.

## Preserved portfolio, capital and subscription outcomes

No new model improves the preserved portfolio in this worker. Existing swing parameters and all prior evidence remain intact. Eight identical historical baseline accounts were reused, not regenerated. Eighteen new mechanism/scope accounts and54 new capital/profile/delay baseline accounts were executed;8 independent fixed-notional pair screens are separate. Capital-specific results are actual replay scenarios, not linear scaling.

| Capital | Profile | May–July base % | Stress % | Net after calendar intro50 then100/month $ | Net after calendar100/month $ | Net after strict30day intro then100 $ |
|---:|---|---:|---:|---:|---:|---:|
| 100 | STANDARD_RESEARCH | 15.36 | 14.42 | -234.64 | -284.64 | -334.64 |
| 100 | AGGRESSIVE_RESEARCH | 15.36 | 14.42 | -234.64 | -284.64 | -334.64 |
| 500 | STANDARD_RESEARCH | 20.78 | 17.58 | -146.11 | -196.11 | -246.11 |
| 500 | AGGRESSIVE_RESEARCH | 19.45 | 16.51 | -152.73 | -202.73 | -252.73 |
| 1000 | STANDARD_RESEARCH | 16.96 | 13.93 | -80.36 | -130.36 | -180.36 |
| 1000 | AGGRESSIVE_RESEARCH | 20.67 | 16.82 | -43.35 | -93.35 | -143.35 |
| 5000 | STANDARD_RESEARCH | 18.14 | 13.15 | 656.95 | 606.95 | 556.95 |
| 5000 | AGGRESSIVE_RESEARCH | 20.83 | 17.20 | 791.47 | 741.47 | 691.47 |

Calendar3-month charges are$250 introductory-then-regular or$300 regular. Strict30day billing over92days has4 charges: $350 introductory-then-regular or$400 regular. Actual deployed billing was not inspected; show both rather than understate cost. These external customer-cost sensitivities do not withdraw fees from trading collateral. No trading return here is a forward guarantee or a reason to increase capital/risk.

## Intraday/VIP participation and remaining objectives

- More intraday trades produced losing expectancy, so none is added to VIP or customer execution. There is **no demonstrated participation improvement from a qualified intraday sleeve**. New definitions stay disabled/shadow and outside runtime/VIP release allowlists.
- Existing swing remains known historical evidence, with missing full production-account parity and VIP lifecycle qualification documented in1.2B. Same-scope3-asset November swing returns12.77% base/11.99% stress from14 decisions; do not splice these with the earlier10-asset29.43% case.
- This worker does not validate sub5minute execution. Native15m taker-volume/trade-count fields are aggregates, not genuine tick/LOB flow. No granular-flow profit result is fabricated. No new market data were downloaded.
- Capital-specific monthly paths, sampled floatingDD, adverseOHLC envelope, long/short cash, holdings, active days, delayed entries and all costs are retained in combined-summary/receipts. Only3 complete months exist; partial November is labeled. Aggressive15–30% monthly and frequent, positive-edge VIP remain unmet; Standard is not declared commercially complete either.
- December3–31 and provisionalNovember27–December1 holdouts remain unconsumed. No new research rule or failed cell alters them.

## Exact next research instructions

1. Read checkpoint and registryC rows. Do not repeat these four intraday rules, pair fit, prior funding reversal or volume ignition; do not fit symbol/session exclusions from losing cells. Preserve the swing IDs and source evidence.
2. Next distinct Crypto experiment: genuine event-flow markout feasibility. First inventory retained aggTrades/trades and bid/ask evidence; candle fields cannot substitute. If absent, acquire only a predeclared small non-holdout calibration day (e.g. SOLUSDT2025-06-05), preserve raw hashes and use adverse taker-cost floors. Measure causal aggression/absorption markouts at30/60/180seconds before implementing an account strategy. If executable bid/ask is absent, label trade-price screening and do not claim fill validation. No months of downloads or new infrastructure.
3. Only if net markouts exceed costs with sufficient observations, freeze an event-triggered entry and independent later-day confirmation, then use the existing account-risk engine. Otherwise replace the mechanism. Do not increase risk or suppress fees.
4. Mission1.3 Forex may proceed with the existing GBPUSD RSI2/USDJPY H1 band core while this Crypto gap remains explicit. Do not block every product indefinitely or advertise current Crypto as meeting the aggressive target.
5. Reproduce this worker with retained normalized inputs, bundle/run commercial_c_signals.ts HISTORY and NOVEMBER, commercial_c_screen.py, then --combine; commercial_c_pairs.py and this report. Save all outcomes and next instructions, push to the existing PR.
