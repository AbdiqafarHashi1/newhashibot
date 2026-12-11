# Phase 3 — Personal Forex and Gold Execution

## Scope and acceptance
Develop Personal Forex and Gold as separate configurable strategy groups. Preserve Signal Mode and the Crypto Phase 2 branch. Forex Prop remains suspended. Research objectives, not guarantees: 10–20% average monthly growth, 30% stretch; useful intraday frequency (original aim 2–3 opportunities per day); assess drawdown, execution costs, and account survival. Owner intends to test strategies on authorized accounts; do not fabricate profitability qualification. Before enabling real-money entries, verify provider connection, native order protection, reconciliation, risk and explicit live authorization.

## Implementation direction
- Preserve existing eligible Forex/Gold configurations as references and selectable options.
- Gold: translate owner-described M5 support/resistance rejection, directional momentum and short-duration baskets into deterministic closed-bar entry rules. Treat each basket as one total risk budget; no martingale, no unprotected averaging. Design optional TP1, confirmed breakeven, runner and maximum hold.
- Forex: design distinct intraday trend/retest, session breakout and failed-breakout/reversal candidates, initially EURUSD, GBPUSD and USDJPY. Use broker-native candle data, spread and tick value; observe session clocks, stale quotes, minimum lot and stop-distance rules.
- Reuse existing MT5 bridge and authenticated account lifecycle. Keep exact strategy IDs in normal account configuration, demo/live environment separation, ownership, exposure/stop-risk caps, native protective orders and idempotent reconciliation. Owner trial and customer release are separate concepts.
- Start with existing code and archived evidence; avoid another broad mandatory profitability sweep. Add focused structural tests for entry geometry, configuration, provider scope and trade lifecycle.
- No activation, credentials, orders, production deployment or new customer permissions in this branch without the relevant account/environment checks.

## Dependency
Branch created from main at 83fb2c6d5cb38d953c6f77ca0e0d51972c39d2fa while PR #295 final CI runs. Integrate the accepted Crypto merge before Phase 3 cross-phase changes. Supabase was last reported inactive. Phase 2 research is frozen; remaining release/connection verification is separate.
