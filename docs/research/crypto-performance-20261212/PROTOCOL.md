# Crypto performance search, frozen 12 December 2026

Owner directive reopens broad research across strategies, exits, risk and combinations. This supersedes the earlier exploratory stop, without authorizing account activation or provider orders. Existing Signal VIP, Personal H4 and Cell47 releases remain controls. An owner-reported external/Gemini result has no supplied artifact and is not a measured baseline.

## Source and time boundaries

Core universe is the retained Cell47 ten: BTC, ETH, SOL, XRP, BNB, DOGE, AVAX, LINK, SUI, ADA, all USDT perpetuals. This fixed existing universe avoids selecting today's top winners; it is not a claim of a survivorship-free whole-market universe.

Restore local files before downloading. The local durable archive has three assets in May–July 2025 and ten in November 1–26 2026. The Phase 2 long-period Actions artifacts preserve results and manifests, but their workflow upload paths omitted the raw hourly archives. Missing original hourly trade/mark/funding archives may therefore be reacquired from Binance's published monthly archive, with publisher CHECKSUM verification and a complete manifest. New minute inputs are needed only to measure the declared clock-phase hypothesis and delayed entries. No simulated quotes or invented funding.

Warmup: October–December 2024. Development: January–December 2025. Validation: January–October 2026, disclosed as chronologically later **previously researched data**, not an untouched holdout. November–December 2026 and all final reserved periods remain unopened. Every development trial is retained. Nominee selection is written before validation results are computed; validation cannot trigger a replacement or retuning.

## Distinct mechanisms and configuration grid

Six entry families: retained C1 H4 fair-value-gap retest, C2 H4 Donchian, C6 hourly EMA20/50 pullback, Personal H4 pullback; plus two new hypotheses:

1. **Opening-flow persistence:** net taker imbalance in the first minute at minute 00/15/30/45, measured over the preceding completed hour. Trade its direction only with a same-direction completed hourly body, body between 0.1 and 1 ATR, close in the directional outer 30% of the range, and H4 EMA24/72 agreement. Thresholds 0.15/0.25/0.35. Stop distance 1.5 hourly ATR. Matched off-phase minute 07/22/37/52 observations are a diagnostic control, not an additional post-result strategy.
2. **BTC-flow propagation to lagging peers:** BTC meets the preceding flow test; eligible altcoins have the same H4 trend and a directional hourly close, while their volatility-normalized hourly move trails BTC. Rank by the causal normalized lag; at most two new peer proposals per hour. Thresholds 0.15/0.25/0.35; same 1.5 ATR stop. This tests directional propagation, distinct from the previously rejected contrarian beta-residual recovery.

Literature motivates hypotheses; this is not a claim to replicate their results: [Kim and Hansen, quarter-hour order flow](https://arxiv.org/abs/2607.09426); [Liu and Tsyvinski, crypto-specific momentum](https://www.nber.org/papers/w24877); [Liu, Tsyvinski and Wu, common crypto risk factors](https://www.nber.org/papers/w25882). An hourly or minute aggregation must not be described as tick/order-book execution evidence.

The four retained families have three prespecified entry filters: original; BTC H4 EMA24/72 direction agreement; and ATR/price between the trailing 720-hour 20th and 80th percentiles. The latter two are filter variants, not new mechanisms.

Four exit packages: full 1R/48h; full 2R/72h; half at 1R, stop to entry, rest at 3R/96h; or a full runner with 2 ATR trailing after 1.5R/120h. Trailing uses completed bars and only applies to a subsequent bar. Thus 6 × 3 × 4 = **72 single configurations**. All 15 two-family combinations using the middle entry filter are measured with full 2R and partial 1R/3R exits (30). Two five-family combinations join C1/C2/C6 with both new flow families at those exits (2). Total **104 declared configurations**, plus unchanged archived-control replays and the off-phase diagnostic. Risk or cost arms are reported separately and never counted as extra edge mechanisms.

## Admission and accounting

Signals use only completed observations; fills are no earlier than the next bar open. Same-symbol concurrency is forbidden. Personal allows one/two/three slots as declared per arm, with capped 10x gross notional and explicit peak/daily stop guards. Prop retains two slots, one altcoin beta exposure, reserved stop risk and account floor headroom. Native trade candles resolve stops/targets conservatively; mark candles bound equity. Entry/exit fees, adverse slippage and every carried funding event are charged. No favorable same-bar trailing or cost-free breakeven. Ambiguous stop and target touches take the adverse stop first. End-of-window open risk is marked and reported, not silently dropped.

Ordinary costs: 6 bps taker + 5 bps slippage per side. Adverse: 6 + 10 bps. Native provider fill/lot/basis uncertainty remains explicit. Neither estimated execution nor offline accounting certifies provider permissions.

## Mode objectives and frozen selection

- VIP: 4–5 completed references/calendar day, 65–75% net wins, PF at least 1.5, positive ordinary and adverse expectancy. Report frequency/zero days, longest loss streak, expectancy and drawdown even if every target fails. Separate native 5/15-minute arrival verification for frozen nominees; hourly screens alone cannot certify subscriber delivery.
- Personal: report monthly return distribution, fraction of months reaching 30%, 90-day doubling cohorts, 2–3 entries/day, maximum marked drawdown, margin and survival. Risk arms 1/2/3/4% and slots 1/2/3 are scenario scaling, never proof of new edge. Preserve original 2% H4 control.
- Evaluation: retain CFT and Hyro current profile comparisons, both phases, minimum-day/consistency gates where evidenced, 30/60/90/180-day completion, all breaches and censored paths. Target 70% eventual with a majority under 30 days; overlapping starts are dependent and not a probability guarantee.
- Funded: measure 5% internal cycle locks separately from provider payout availability, with continuous survival and closed-cash accounting. Existing protected rolling lower-threshold control remains separately visible.
- Instant: 3% internal objective with Hyro static 5%/daily 3% reference constraints, 0.35% entry-risk ceiling, first/repeat-cycle distinction and no invented payout approval.

Development ranking is lexicographic: adverse profitability and survival first; then mode-target distance; then drawdown; then simplicity and lower risk. Freeze at most two nominees per mode before any validation scoring. Preserve all failed candidates. If none qualifies, retain the existing supported winner, record the gap and do not promote a failure. Shared native/customer routing changes require coordination with the root and account-wiring owner; no Supabase deployment, START, orders or payouts occur here.
# Accounting specification before outcomes

The fixed account replay uses 10× assumed leverage for Personal and 5× for prop
scenarios, with an 80% equity margin reservation ceiling. The stated 10× gross
notional cap remains an upper bound; the margin constraint can be tighter.
Hyro Instant additionally applies 25% initial margin and 2× initial notional,
with a 10% sizing cushion. No market-specific tier or liquidation parity is
claimed. CFT's current opposite-direction restriction is conservatively
implemented as no opposite entry until 24 hours after the previous entry.
Hyro current new-contract evaluation uses four qualifying close-days per phase
and a 40%-of-target daily contribution cap. Legacy five-day contracts are not
silently changed in production. CFT's exact 00:05 reset is only an hourly
approximation at screening resolution. Funded 5% objective locks are separate
from CFT's 15 traded days or 30 calendar days request condition; hypothetical
repeat-cycle debits wait until the modeled request date and resume no earlier
than the next UTC day. Provider approval is always false in study outputs.
For partial exits, ambiguous TP1-and-entry-stop bars choose the adverse return
to the protected stop and count one fully closed position in win-rate metrics.

