# September 1 BTC VIP pilot: completed

The original frozen runner used 965 native Binance USD-M BTCUSDT 4h candles (causal warm-up; six tested closes) and the Tardis Binance Futures quote archive on September 1, 2025. Downloaded 18,893,471 compressed bytes, gzip integrity verified. The matcher read 1,322,183 quote rows; one failed its validity/freshness criteria. The quote recorder spans 00:00:00.794164 UTC through 23:59:59.926037 UTC.

All six unchanged source evaluations returned `FROZEN_FAMILY_CONDITION_ABSENT` for `crypto.launch-trend-pullback-48-1.5-5`. No candidate was available for the 0-, 5-, or 15-minute observations. This is a measured no-proposal day, not a rejection at each delay. The price, executable size, fill parity and lifecycle metrics for actual candidates are unmeasured. One source on one market day cannot establish aggregate VIP frequency or profitability. No rule or deployment change.

Four independent offline matcher tests passed. Reproduce with [RUN.md](RUN.md). SHA-256:

- Binance source 4h payload: `aabd26de7a37070975a0c513c72948f1f05c50fbd698d6e780ece7cb766f1c43`
- Tardis quote gzip: `2904386a77f564a37aa2b05cad634b5a497c0ec33bc2ee9e3cedd78c6794aff6`
- [Derived receipt](receipt.json): `fd68068a17bdf8396b245e4b302459b1c27fb6526c02cf176ca6252e2da02773`

A follow-on should predeclare additional available quote days independently of their P&L. Any candidate-conditional quote check must clearly separate its sampled fills from actionable frequency counted across every source close in a contiguous causal window. Do not change the setup to manufacture a trade.
