# Unlimited-time Crypto Prop 2-Step on ten perpetuals

## Contract and scope

The evaluation models the requested $25,000 account, 8% and 5% targets, 5% daily loss, 10% static loss and unlimited evaluation time. Crypto Fund Trader's current FAQ reports equity-based breaches, a 00:05 UTC daily balance snapshot, and no minimum or maximum evaluation duration. The replay uses the 00:00 UTC opening balance after booked funding and resting opening fills as the nearest hourly proxy. No early entry-pause threshold or evaluation risk throttle applies. [Crypto Fund Trader FAQ](https://cryptofundtrader.com/faq/)

Breakout retired new sales of its 2-Step evaluation. Its legacy $25,000 rules list 5% then 10% targets, 4% daily loss at 00:30 UTC and 6% static drawdown. Those rules describe a separate product. [Breakout legacy 2-Step rules](https://intercom.help/breakoutprop/en/articles/15192308-what-rules-apply-to-my-existing-2-step-breakout-evaluation)

The modeled Funded strategy can withdraw at the specified thresholds without a waiting period. Crypto Fund Trader's standard Funded reward schedule requires 15 trading days or 30 calendar days, plus eligibility review. Provider approval, waiting periods, account fees, firm-specific symbol leverage and other contract checks are outside this research simulation. Report alternative 80% and 90% modeled cash shares of gross debits. [Crypto Fund Trader FAQ](https://cryptofundtrader.com/faq/)

## Data and portfolio

Use Binance USDT perpetual trade candles, mark candles and archived funding for BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT, BNBUSDT, DOGEUSDT, AVAXUSDT, LINKUSDT, SUIUSDT and ADAUSDT. The tape covers January 2025 through November 2026, with October–December 2024 for indicator warm-up. Reuse the verified first five symbols. Validate the archived settlement events on the additional symbols and apply each event at its recorded time, including shorter intervals where present. Keep the previous 6 bps taker fees, 5 bps adverse slippage per fill and 10× portfolio gross notional limit.

Keep the original C1 FVG and C2 Donchian entries. Apply E's saved 4H EMA50 directional or flat gate to all three engines. Block altcoin exposure in the opposite direction when the previous completed BTC 1H candle moves more than 2% open to close. Same-hour orders use C1, C2, then C6 priority, with symbols in the requested order. Apply a one-position-per-symbol limit and two slots across the account. Evaluate entry at the first 1H opening after confirmation.

- C1 uses a full 1.35R target with the original stop and no breakeven adjustment.
- C2 books half at 1.50R, sets the residual stop to entry, and ratchets it using 2.2× confirmed 4H ATR behind the favorable price extreme. An hourly stop and target conflict resolves stop-first. The intrabar TP1 and ratchet affect the remaining exposure from the next observed bar, except gap TP1 fills at the opening are applied immediately. Stop and target fill costs are charged per executed leg and original fees and funding are allocated by size.
- C6 requires directional alignment with closed 4H EMA50 and 4H ADX(14) ≥ 22. On 1H, require EMA20/EMA50 alignment at confirmation. The preceding candle must touch EMA20 and close on the trend side of EMA50. The confirming candle closes beyond the prior extreme in its own candle direction, with volume over 1.3× the prior 20 bars. Stop below/above the three-bar extreme by 0.6× 1H ATR(14), and exit in full at 1.35R with no breakeven adjustment. Tests cover both order directions.

## Risk and withdrawal accounting

Size equity-based stop risk with stressed entry and stop fill costs. Phase 1 uses 2.00% and Phase 2 uses 1.75%. Funded uses 0.65%, falling to 0.35% below $24,375 and 0.20% below $23,875. The tiers are reevaluated on each entry. The campaign checks opening and closing equity and an adverse hourly mark bound. It cannot resolve the exact sequence of two symbols' intrahour extremes.

Mid-month, check marked, liquidatable monthly P&L at both ends of each available hour. If it reaches +4.00%, flatten and withdraw once the closed net meets that threshold. At the final UTC close of each month, check booked profit of +2.25% and flatten any remaining positions before rechecking the threshold and debiting. The debit must leave balance at or above the static floor. Each successful payment locks entries for the remaining month. Cross-month positions that have not triggered a payout carry through on the continuous account, with eventual realized P&L assigned to the closing month. The standalone reports show end-of-period equity separately for open inventory.

Use the same January 2025 through August 2026 cohort starts as the saved 90-day receipt. Follow every cohort until a rule breach or the common data end at December 1, 2026 00:00 UTC, including any Funded activity after both passes. Report unfinished, unbreached evaluations as open at the data boundary. Run each of 23 months separately on fresh capital and once on a continuous account. The two additional controls extend the prior portfolio's deadline only and remove C6 alone from the new portfolio.

Download or restore missing archives with `python3 scripts/research/mission1/crypto_prop_ten_coin.py --download`. Recompute all paths with `python3 scripts/research/mission1/crypto_prop_ten_coin.py`. The compressed Challenge and Funded ledgers match receipt case order. The Funded ledger contains the 23 standalone months followed by the continuous account.
