# Distinct Forex and Gold mechanisms — frozen research protocol

Frozen on December 12, 2026, before calculating this study's outcomes. The owner requested broad actual research and preservation of the strongest configurations. This study contains **two new information families and 504 configuration variants**, not 504 independent strategies. Existing releases, rejected hypotheses and reserved dates remain unchanged. No broker or database writes are part of the study.

## Inputs and chronological split

Restore existing Actions artifact **16601198377**, run **48938064184**, `native-exness-reference-7495b128b1b0e51b8f89366e29003103b4d2c3f7`. ZIP SHA-256: `61d3032eeb913f314b8be6c64eacfa5ee56f6d4cc557cf7bb8c383301be45e3f`. It contains 48 month/symbol manifests, 294,502 observed M5 bid/ask bars derived from 99,383,570 reference-broker ticks: AUDUSD, EURUSD, GBPUSD, USDCAD, USDJPY and XAUUSD, January–August 2025. Verify every normalized payload against its existing manifest. Preserve original archive hashes. No quote-volume-as-traded-volume or synthetic candles.

| Block, UTC half-open | Use |
|---|---|
| 2025-01-01–2025-02-01 | Warmup only |
| 2025-02-01–2025-05-01 | Development selection; three monthly components |
| 2025-05-01–2025-07-01 | Fixed chronological validation; two monthly components |
| 2025-07-01–2025-09-01 | Fixed later diagnostic; two monthly components |

All these dates have previous project use. Chronological validation here is **not** an independent final holdout. No November/December reservation is opened. Features may use earlier completed observations across block boundaries. Entry must leave its declared maximum holding horizon inside the scored block; use the known horizon at admission, never eventual exit.

## Family 1: F3_SESSION_NOISE_MOMENTUM_V1 — 432 variants

For each of the six quoted symbols, use complete M30 BID bars and two separately counted session trials: London 08:00–16:30 `Europe/London`; New York 08:30–16:00 `America/New_York`. DST comes from the IANA clock. At each completed M30 boundary, calculate the mean absolute open-to-current-time return from the **previous 14 complete sessions** at that same elapsed session time. No current-session observation enters that mean. The upper/lower bands are today's observed session BID open times `1 ± multiplier × historical_mean_absolute_move`.

Propose an entry only on a closed-bar crossing from inside to outside the corresponding band. The first completed bar compares against the observed session open. Require complete current-session bars through the decision and all 14 historical values. Require the preceding 14-bar ATR calculated from completed M30 bars; no future interpolation. Freeze multipliers **0.75, 1.0, 1.25**, hard stops **1.0 or 1.5 ATR**, exits **fixed 1.25R, fixed 2R, or return inside the contemporaneously available band**, and maximum holding **120 or 240 minutes**. The band-return arm retains a 3R emergency profit target and the initial hard stop. It is a management hypothesis, not an additional entry family. Exit at session end at latest; reject entries with less than 30 minutes left. One active position per standalone configuration.

Count: 6 symbols × 2 sessions × 3 multipliers × 2 stops × 3 exits × 2 horizons = 432.

The source is the authors' SPY intraday-noise study: [paper, September 22, 2025 revision](https://concretumgroup.com/wp-content/uploads/2026/02/Beat-the-Market.pdf), [author explanation](https://concretumgroup.com/exclusive-interview-with-carlo-zarattini-combining-quantitative-and-discretionary-trading/), [author implementation discussion](https://concretumgroup.com/backtesting-7-years-of-free-data-beat-the-market-an-effective-intraday-momentum-strategy-for-the-sp500-etf-spy/). The original market is an equity ETF. FX/Gold sessions, crossing-only admission, hard ATR stops and fixed-target arms are **new adaptations**, not published FX profitability. No VWAP is reconstructed from dealer quote counts. This code is an original implementation of the stated rules; no unlicensed source code is copied.

## Family 2: F3_FX_RELATIVE_MOMENTUM_V1 — 72 variants

Use the synchronized completed H1 observations for AUDUSD, EURUSD, GBPUSD, USDCAD and USDJPY. Convert every return to USD per unit of the non-USD currency. Add USD with strength zero. For **24 or 72 completed common hourly observations**, score each currency by its log return divided by lagged hourly-return sample volatility times the square root of the lookback. A feature window with an internal observation gap greater than three hours is unavailable; no gap filling. The horizon counts observed common hours, so elapsed wall time may be longer. At least two consecutive completed hourly updates must name the same strongest and weakest currencies, each with rank gap at least **1.0 or 2.0** normalized units.

Trade only if the actual strongest-versus-weakest cross is directly present in the restored broker data. This five-major panel can trade a USD cross only when USD is one extreme. Other cross selections are explicitly counted unavailable; synthetic cross prices are not executable substitutes. At most one panel position at a time. Decisions are 08:00–16:00 London. Hard stop **1.0, 1.5 or 2.0 H1 ATR**; full target **1.25, 2 or 3R**; maximum hold **6 or 12 hours**, clipped at New York 16:00. No planned rollover exposure.

Count: 2 lookbacks × 2 rank gaps × 3 stops × 3 targets × 2 horizons = 72. Symbol choice is endogenous to the frozen current ranking, not a later best-symbol selection.

The source is [BIS Working Paper 366, December 13, 2011](https://www.bis.org/publications/working-paper-366-currency-momentum-strategies). Its original currency-momentum evidence uses much longer formation and holding horizons; the H1 specification is an unproven transfer hypothesis. It differs from the prior weekly ALFRED/H.10 per-currency study by using synchronized native intraday cross-sectional ranks and one directly quoted extreme pair. The information set is new; common stop/target variations are counted only as variants.

## Execution and all-outcome accounting

Enter on the first observed M5 quote bar at the decision boundary (or the declared 5/15-minute subscriber-arrival boundary), using ask for a buy and bid for a sell. BID-bar timestamps do not establish sub-bar quote latency. Hard stops and targets are executable on bid for a long, ask for a short. When both levels touch in one M5 bar, stop wins. Gaps through stops fill at the worse observed open; positive target gaps receive the target only. Stop/target geometry is frozen from the decision close. Do not widen a stop after an adverse fill. Reject entries if observed spread exceeds 10% or arrival displacement exceeds 15% of initial stop distance, or the remaining target is nonpositive after reserved costs.

Ordinary cost: observed spread plus USD **3.50 per lot per side**, **0.5 basis point per FX side**, **USD 0.02 per Gold ounce per side**. Adverse: observed spread plus USD **5 per lot per side**, **1.5 basis points per FX side**, **USD 0.05 per Gold ounce per side**. These match the previously declared VIP reference assumptions and are broker scenarios, not measured target-account fills. Keep spread, commission and slippage separate. Use contemporaneous USD conversion for quote-currency P&L. One standard FX lot is 100,000 base units; Gold is 100 ounces. No holding is planned through New York rollover; no invented historical swap series.

Any entered trade whose required quote path is incomplete is **unresolved**, remains in the denominator and is shown separately. It never becomes an invented profitable close. Selection also deducts a conservative 1R per unresolved trade from resolved net R, with unresolved fraction capped at 2%; report this as a bound, not an actual settlement. Keep every rejected entry/reason and every resolved/unresolved trade. Before a delayed entry, any observed hard-stop/target touch cancels the stale proposal. Score Nairobi weekdays including quiet days and record covered versus missing dates. TP target touches are not automatically net wins.

## Frozen nomination and evaluation

Run all 504 configurations at ordinary and adverse costs on development only. An admissible development nominee needs at least **30 resolved trades**, positive ordinary net in at least **two of three development months**, ordinary PF at least **1.10**, positive conservative adverse net R, and unresolved fraction at most 2%. Rank by the weakest monthly ordinary net R divided by `max(2, monthly maximum R drawdown)`, then adverse net R, then immutable configuration ID. Choose at most one per symbol/session for noise, and one per lookback for relative momentum. If a group has no eligible winner, retain its highest-ranked nonempty diagnostic arm explicitly as rejected; do not silently loosen selection.

Write the complete development table and immutable nominee list/hash **before** scoring validation. Evaluate the fixed list once on May–June and July–August at ordinary/adverse costs and 0/5/15-minute arrival. No validation-driven parameter change. Report all nominees, including failures. Statistical intervals and tail-day removal are diagnostics; do not turn them into a second hidden search. An integration nominee must retain positive ordinary and adverse net in both later blocks, at least 30 total later resolved trades, and no unresolved-rate violation. A failure remains implemented research only.

## Controls and mode scoring

Export the existing exact native `forex.custom-replacement-gold-rsi-h1-v1` evaluator on the same restored history, preserving its 1.5R target, six-hour horizon and native-history rules. Repricing this unchanged control on the newly restored matched panel is a necessary comparison, not a new candidate. Retain the prior six-month control receipts unchanged.

Compare control alone, each frozen nominee alone and control-plus-nominee under a synchronized account-event clock. Baseline has priority on simultaneous signals; no two positions on the same symbol and no overlapping USD FX legs. Attribute admitted additions and displaced control entries. Do not count split child orders as extra decisions.

Predeclared portfolio risk scenarios: Personal **0.5%, 1%, 2%** per decision with one or two slots and a **20% account peak stop**; account capitals **USD 500, 5,000 and 25,000**, minimum/step **0.01 lot**, gross margin assumption **1:100 FX and 1:100 Gold**, 30% margin-use ceiling. Keep higher-risk results separate from entry-edge evidence. Prop Evaluation **0.25% or 0.5%**, Funded **0.25% or 0.5%**, Instant **0.15% or 0.25%**; preserve real provider limits and report bounded booked/equity scenarios rather than claiming provider certification. Two-stage completion, internal +5%/+3% cycle attainment, withdrawal eligibility and actual payouts remain separate quantities. Use the existing corrected sequential model where full native account parity is unavailable and label that limitation.

VIP scorecards report 4–5/day, 65–75% net wins and PF 1.5 against modeled subscriber fills, not deliveries. Personal reports monthly distribution and 90-day doubling alongside drawdown, refused minimum lots and capital feasibility. Prop reports every start's pass/fail/unresolved disposition, not only completed accounts. Preserve the best existing configuration when no new candidate improves it; no return guarantee or qualification is manufactured.

## Reproduction and integrity

All new work is under `scripts/research/phase3-distinct/` and `docs/research/phase3-distinct-20261212/`. Record protocol, source, candidate-list and code digests in receipts. Tests must challenge look-ahead, source hashes, incomplete sessions, FX orientation, delayed-entry cancellation, stop-first ordering and unit/cost arithmetic. Root owns any later shared strategy/scanner integration and top-level registry changes. No remote commit, deployment, account start or Supabase action is performed by this worker.
