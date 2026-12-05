# Crypto Prop iteration 3 · fixed ablation

Use the iteration 2 input hashes, windows, 5 bps per side commission, 10 bps per side adverse execution friction and observed funding. Preserve the 2% daily breaker, 6% static lock, 24-hour two-loss cooldown, phase targets, lot sizing, 30% margin allowance, 2% aggregate entry risk cap and two slots. Retain the existing risk schedule for D, D1 and D2. For D3 cap each inherited size at 1% of current equity, so the existing lower drawdown tier still applies. Run independent accounts for the baseline and each variant. Strategy C is outside the matrix.

| Variant | Entry | Exit | Universe |
|---|---|---|---|
| D | Iteration 2 compression, closing breakout and second 4H close | 60% at 1.8R, price breakeven, 2 ATR runner | BTC, ETH, SOL |
| D1 | Same as D | 25% at 1.5R, price breakeven, 3 ATR runner | BTC, ETH, SOL |
| D2 | D plus confirmed 4H Close vs. EMA200 and Daily EMA21 vs. EMA50 in the same direction | Same as D1 | BTC, ETH, SOL |
| D3 | Same as D2 | Same as D1 | Retained subset of BTC, ETH, SOL, BNB, XRP, DOGE, AVAX, LINK |

Use the confirmation candle's closed 4H price and the latest complete UTC daily close available at that time. A daily candle comprises six complete 4H bars. Each EMA is recursive and seeded with the first available close. The retained November data begins October 1 for most pairs and September 20 for ETH, so November has 31–42 pre-window daily closes. Most pairs have 186 pre-window 4H closes. Early-window regime classification is sensitive to available warmup. May–July uses retained March–April warmup (61 daily closes). No threshold fitting or new dates. D3 uses all eight retained November pairs (DOGE M15 aggregated from complete M5 candles) and only BTC/ETH/SOL in May–July. Preserve original execution order for simultaneous candidates.

Use the same initial 1.5 ATR stop on all rows. Recalculate TP1 from the adverse modeled entry. Do not force a partial when the venue lot sizing cannot support both legs. Breakeven denotes the entry price and fees still apply. Directional win rates use naturally closed positions with positive net P&L. Profit factor and total return include closing any residual position at the terminal mark. Quote account targets from their own Challenge or Funded replay.
