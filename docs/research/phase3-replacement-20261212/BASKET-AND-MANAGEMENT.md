# Phase 3 basket and management decision — 2026-12-12

Preserve the Gold H1 RSI replacement identity and fixed exit geometry. The reference management comparison used six monthly windows, ordinary and doubled cost, with pre-entry reset-crossing restriction (not the same admission assumptions as the older portfolio screen). Gold-only fixed exits, doubled cost:
- Personal 0.5% risk: 1.45% average monthly return, 1.58% max sampled drawdown, 5/6 positive months.
- Personal 1% risk: 2.92% average, 3.14% maximum sampled drawdown, 5/6 positive.
- Personal 1.5% risk: 4.39% average, 4.68% maximum sampled drawdown, 5/6 positive.
- Personal 2% risk: 5.89% average, 6.18% maximum sampled drawdown, 5/6 positive. This is a research risk comparison, not automatic permission.
- Funded at 0.5% risk: 1.57% average; Instant at 0.35%: 1.07%. Neither reaches the stated monthly standard.
- Fixed exits beat BE, partial+BE and partial+trail on Gold-only. Combined Gold/EURUSD variants did not beat Gold-only at comparable risk and drawdown. Do not replace the baseline or promote these variants.

Evidence: Actions run 48931533328 (1,152 account scenarios). Sequential challenge evidence 48930591068: no complete two-step pass within 30 days in any tested setting (22 overlapping weekly starts per setting). At 90 days, Gold-only bounded sprint FundedNext had 2/14 ordinary and 1/14 adverse passes. No real account or payout claim.

Five-leg Gold cash basket: 128 hypotheses from closed M1/tick context, run 48931427792. Three development candidates, zero passed transfer and cost stress. Best development channel/trail: 97 baskets, 485 orders, +6.70%, 5.54% drawdown, later transfer -12.28%. Closed M5-context variant run 48931674854: 128 hypotheses, two selected, zero passed transfer and stress. Do not promote either family. Public design references: https://github.com/fauzicihuyy/Gold-Scalping-Fauzi-Cihuyy/blob/main/GoldScalpPro.mq5 ; https://github.com/MT5-Automation-Labs/mt5-gold-scalper-ea ; https://github.com/Muhammad-TalhaK/mt5-xauusd-basket-ea . Independent implementation, no copied code, no martingale or averaging down. The $5/$15 cash target scales with the per-leg volume; scenarios use five equal legs and staggered closes. Profit target is not guaranteed.

Complementary transfer 48931774339 selected only the XAUUSD M5 failed-reclaim variant from September/October residual trades; November failed materially and higher frequency did not improve returns. Keep in research only. Subsequent revision separates retrospective simultaneous-MAE diagnostic from causal entry gating. No customer defaults changed.

Provider review: funded 5%, Instant 3% internal objective with no entry recommendation once reached, separate from provider reward eligibility. Actual MT5 Instant account schema, authenticated provider evidence, dispatch, and payout state still require implementation; review does not grant order authority. Phase 3 candidates explicitly remain demo-only until exact qualification. Preserve existing Signal/Crypto releases and established legacy account behavior. No merge or real orders.
