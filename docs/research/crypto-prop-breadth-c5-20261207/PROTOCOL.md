# BTC breadth, C5 and equity protection

## Frozen reference

Use the same checksum-verified Binance perpetual trade, mark-price and funding archives and 20 matched monthly Challenge starts as the [E-gated C1+C2 replay](../crypto-prop-c1-c2-macro-20261207/PROTOCOL.md). Evaluate 90 calendar days per start (January 2025 to August 2026 starts), 23 independently capitalized Funded months (January 2025 to November 2026), and one continuous Funded account over the same 23 months. Inherit $25,000 starting equity, sequential 8%/5% targets, a 5% firm daily limit and 10% firm static limit. Apply 6 bps taker fees and 5 bps adverse slippage per fill, archived funding, and the prior margin and mark-accounting rules.

## Admission and exit

- Keep the saved E macro gate, C1 FVG and C2 Donchian signals and exits. Require latest confirmed BTCUSDT 4H ADX(14) ≥ 22 for C2 on all five symbols. No new restriction on C1.
- For C5, use only BTCUSDT and ETHUSDT while confirmed BTCUSDT 4H ADX(14) < 20. Use Bollinger(20, 2.2 population standard deviations), Wilder RSI(14), and adjacent 4H candles. A long requires a prior close below its lower band with RSI < 25, then a bullish close above the current lower band. A short is symmetric with RSI > 75. Use the two-bar extreme plus a half-ATR(14) buffer outside it. Use a fixed +1.65R exit and the original stop without any breakeven adjustment.
- Give C1/C2 priority. C5 cannot enter with trend inventory open and exits at the next observed opening quote when confirmed BTC ADX reaches 20 or a valid trend entry would otherwise contend. Opening stops have priority. Confirmed 4H signals are evaluated at the corresponding replay hour opening with adverse fill costs.
- Maintain one position per symbol and two total, the opposing 2% BTC hourly guard on altcoins, and the UTC-day −2.2% entry breaker.

## Account protection and payout

Size new positions from current total equity. Normal stop-risk is 1.20%, 1.10%, and 0.60% for Phase 1, Phase 2 and Funded. Below $24,250 in marked equity, including an adverse intrahour observation, switch to 0.55%, 0.55%, and 0.30%. Recover normal sizing only once an opening or closing equity mark is above $24,750. Stage resets clear protection. Monthly Funded resets preserve protection in the continuous account. Existing stops and sizes remain in force. Retain the +4.50% closed-profit monthly lock and saved withdrawal debit model. Record modeled cash at both 80% and 90% shares.

Run matched Challenge and continuous controls removing only C5 and disabling only the protection throttle. Verify archived source manifest equality and retain the saved reference receipt digest. The original local replay files were removed by a workspace reset, so inputs and results were restored and recomputed on the same source digests.

Run `python3 scripts/research/mission1/crypto_prop_breadth_c5.py` from the repository root. The output receipt includes all run paths and the two controls.
