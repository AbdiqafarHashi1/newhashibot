# AI asset scope, Personal capital and bridge continuation — 13 December 2026

**Superseded integration status:** the later [AI execution and Signal Mode implementation audit](AI-EXECUTION-AND-SIGNAL-MODE-20261213.md) records the rebuilt source, connected account/SQL/provider/bridge paths and final acceptance work. The inaccessible-worktree and integration-pending statements below describe the earlier recovery stage, not the current release. Retain this document for the original asset/capital design and its 55-test receipt.

## Current scope and status

The owner explicitly instructed: finish implementation; leave Supabase restoration, billing, deployment and connected setup for Phase 5. No Supabase call or setting change belongs to this continuation.

The original AI-generator/objective/bridge working tree remains unavailable on the disconnected executor. Its code was not pushed. The preserved implementation checkpoint is [AI-ORIGIN-EXECUTION-RESUME-20261213.md](../missions/AI-ORIGIN-EXECUTION-RESUME-20261213.md). The new independent asset/capital policy modules in this continuation are committed through GitHub and passed a narrow hosted verification workflow. They must be connected to the recovered account planner/SQL/UI/provider paths before describing the full system as integrated.

No new strategy performance result, continuous signal supply, profit target or provider execution is established by this engineering work. Existing economic research remains unchanged.

## Verified continuation receipt

- Code commit: [`1e7d50e8f9a88d24f875ab1e446fe5e6a5d20689`](https://github.com/AbdiqafarHashi1/newhashibot/commit/1e7d50e8f9a88d24f875ab1e446fe5e6a5d20689).
- [GitHub Actions run 49078924367](https://github.com/AbdiqafarHashi1/newhashibot/actions/runs/49078924367), job `150969260734`: strict TypeScript check passed; **55 tests passed, 0 failed** (22 asset eligibility and 33 Personal capital cases).
- Exact checked runtime: Node 24; repository lockfile via `npm ci --no-audit`; isolated strict `tsc`; `node --import tsx --test tests/aiPolicy/*.test.ts`.
- Review corrected same-kind cross-venue price-comparison bypass, Forex/crypto kind confusion, missing committed daily risk, principal restored by a deposit after loss, withdrawn profits restored by replacement deposits, and ambiguous timestamps.
- New source paths: `supabase/functions/_shared/ai-account-asset-eligibility.ts` and `supabase/functions/_shared/personal-capital-envelope.ts`. The first returns `executionAuthorized: false`; the second returns `executionAuthority: false`. Neither is an order dispatcher or a replacement for the existing Capital Manager.
- No full-path, browser, migration-chain, connected provider, Telegram, customer-payment or market-performance proof was run in this continuation. No Supabase service calls or activation were made. The original unpushed AI/bridge working tree remains inaccessible.

## 1. Who chooses the assets

Use one owner-controlled master market watch roster for shared acquisition and AI discovery. Strategy-specific enabled symbols remain separate; turning an old strategy off must not turn independent AI analysis off.

The account consumes only the intersection of:
1. Master watched asset with exact source/instrument identity.
2. Enabled AI discovery market, timeframe and scalp/intraday horizon.
3. Explicit account choice: inherit the shared roster or a narrower allowlist.
4. Current account-bound provider symbol/instrument capability and program permission.
5. Source mapping, quote freshness and supported management.

Empty or missing account configuration does not silently mean every asset. Inheritance must be an explicit saved selection. Broker aliases and symbol suffixes come from a verified mapping, not string guessing.

Spot, perpetual and broker crypto CFDs are distinct products. An approved mapping must bind the particular source/provider pair and a fresh acceptable basis. Price-domain comparison also applies when instrument types match but venues/quote identities differ; equal product labels do not establish equal executable prices. Gold and silver use the same evidence and mapping principles.

This is new-entry admission. Removing an asset, pausing AI or changing account scope must preserve management of existing positions and the original lifecycle of already admitted watches.

God Mode should display watched, reviewed, provider-supported, account-eligible and blocked assets separately, with exact reasons. It must not label a configured asset as currently reviewed when it was outside that pass's bounded rotation.

## 2. Personal capital profiles

Show $100, $250, $500, $1,000 and above-$1,000 reference bands, but calculate continuously from verified deployable capital. Capital size and risk appetite are separate settings.

Small balance must not automatically increase percentage risk, leverage, position count or urgency. The material small-account restrictions are executable minimum quantity, closing-child minimums, spread/fees, stop distance, rounding and remaining margin.

Retain explicitly selected owner risk profiles within their current authorization. The new layer must prevent the existing House Money profit-triggered percentage increase from stacking on top of partial compounding for selected AI Personal policies.

Include risk already committed to open, pending and uncertain orders in the remaining daily and portfolio allowance. Use one monetary risk envelope, then the existing Capital Manager remains the owner of quantity, notional, margin and provider rounding. Do not fake context.balance or create a second wallet/sizing authority.

A candidate must fit the original stop and source management. If the minimum executable trade/child structure exceeds the account's budget, skip with the minimum required risk and limiting constraint. Do not widen stops, raise the percentage, round quantity up, remove a target or silently convert a runner into a single-target plan.

The existing generic crypto provider path still requires a verified flat book for new entries. Larger capital tiers cannot bypass that capability bound or imply that multi-position execution is already connected.

## 3. Settled-profit compounding

An explicit reinvestment fraction can gradually expand the sizing basis from verified settled net trading profit. A possible initial draft is 50%; it is not a live setting or an empirically optimal value.

Use the approved principal/funding checkpoint and verified ledger after fees, funding and swap. Floating gains, deposits, bonuses and screenshots are not settled trading profit. Cash transfers and withdrawals require reconciliation. Before calculating reinvestment, subtract withdrawals and negative non-trading adjustments from net trading PnL; positive retained gains receive the approved reinvestment fraction and any remaining reduction consumes principal. Keep reported trading PnL separate from these allocation reductions. Replacement deposits do not restore this basis without a new approved funding checkpoint.

Apply losses immediately and fully. Apply upward growth only at the selected settled checkpoint, bounded by current balance, equity and owner capital ceiling. Missing profit evidence disables growth; it must not fabricate a verified zero. Principal-based fallback additionally needs reconciled funding/principal evidence, so a deposit cannot hide a prior trading loss. Unknown funding state waits for reconciliation.

An accounting reserve does not guarantee ring-fenced funds or immunity to gaps, cross-margin losses or provider failure. No additional GPT call is required for any capital tier.

## 4. Leverage and margin

Determine permitted loss and quantity first. Leverage cannot increase the approved loss budget.

For linear crypto, select the lowest permitted setting that meets the approved margin allocation, then require actual provider preflight, bracket/margin-mode compatibility and readback. If the desired quantity cannot fit, the Capital Manager reduces it and rechecks minimums and the immutable management fraction; otherwise it skips. Do not change symbol leverage around existing or uncertain positions without verifying shared scope.

The arithmetic notional/leverage estimate is not liquidation proof. Actual provider checks must cover maintenance margin, stop/liquidation separation, costs, current exposure and account mode. An uncertain leverage-change response cannot be treated as applied.

For MT5, keep the broker account's actual leverage. The bot chooses lots and exposure and uses provider margin/profit calculations plus the final order check. There is no generic per-trade MT5 leverage field that makes a retail account adopt any requested leverage.

Persist configured leverage, effective notional/equity, monetary risk budget, cost allowance, margin use, rejected minimum and actual applied provider settings as separate values.

## 5. Signal Mode source decision

Keep both:
- Original GPT conditional setups.
- Existing strategy setups with genuine current GPT approval.

Both pass through one freshness, duplication, conflict and publication process. Keep their origin labels and per-source outcome evidence. Source priority must not manufacture an agreement or send contradictory duplicate signals.

GPT approval is a review of supplied current evidence, not a measured win probability or new historical performance qualification. Regular market analysis and educational posts can maintain the channel during quiet markets. Do not force trades to meet an activity quota.

Execution remains AI-origin only under the owner's accepted decision; hybrid Signal Mode is a distinct product choice.

## 6. Bridge and phone experience

The existing bridge is included in the original implementation: immutable AI management in command payload/journal, exact full/partial target structure, actual-fill-dependent break-even and maximum hold, with provider receipts sent back to God Mode. That source remains in the inaccessible worktree and still needs complete integrated verification.

Complete these joins on recovery:
- Explicit bridge protocol/capability acknowledgment for the declared AI management. A healthy old heartbeat alone is insufficient.
- Exact account/customer/server/environment identity and lease.
- Broker symbol, tick/contract value, min/step/max volume, stop/freeze distance and hedging/netting capability.
- Fresh bid/ask, broker margin estimate and complete account preflight.
- Quantity/stop/target validation again immediately before submission.
- Idempotent uncertain-send reconciliation; verified native protection before retiring old protection.
- Provider-reported fills and management receipts in God Mode.
- Existing position management while AI/new-entry admission is disabled.

A customer can use only a phone while HashiBot hosts the execution service. MT5 Android displaying trades does not prove the EA/Python bot runs on Android or connects through a universal direct broker API.

MetaQuotes' Python initialize() connects to an MT5 terminal. The current Python bridge therefore needs a running terminal and worker on a suitable host. A managed Windows host can provide that for customers. MetaQuotes virtual hosting supports its own migrated platform environment and is not a documented drop-in host for an external Python worker. An alternative direct broker adapter needs that broker's actual supported API and authorization.

## 7. Required integration and acceptance

1. Recover the original worktree and reconcile it with the remote checkpoint branch. Preserve both sets of changes.
2. Wire the committed asset helper before new account planning, including explicit inherit/allowlist God Mode persistence and verified provider capability receipts.
3. Wire the capital envelope through the existing objective planner and Capital Manager, use one scoped monetary risk authority, and retain existing hard account/firm limits.
4. Add provider cost, margin, leverage readback and settled-ledger evidence adapters; do not let a browser supply authoritative values.
5. Enforce atomic pending/uncertain risk and margin reservations using the existing account claim path.
6. Finish all known original checkpoint blockers: Free-watch redaction, loaded-state geometry, source/conflict admission in both directions, original discovery news evidence, timely dispatch, final adoption and management UI.
7. Run focused integration, actual migration-chain, provider transport and browser tests. No massive backtest or new strategy search is requested.
8. Commit/merge/deploy the complete tested code when available. Keep connected Supabase, Telegram, provider credentials and demo rehearsals in Phase 5.

## Official interface references

- [MT5 Android](https://www.metatrader5.com/en/mobile-trading/android)
- [Python terminal connection](https://www.mql5.com/en/docs/python_metatrader5/mt5initialize_py)
- [MT5 account properties](https://www.mql5.com/en/docs/python_metatrader5/mt5accountinfo_py)
- [MT5 margin estimate](https://www.mql5.com/en/docs/python_metatrader5/mt5ordercalcmargin_py)
- [MT5 preflight check](https://www.mql5.com/en/docs/python_metatrader5/mt5ordercheck_py)
- [MetaQuotes virtual hosting](https://www.metatrader5.com/en/terminal/help/virtual_hosting)
- [Virtual-host migration restrictions](https://www.metatrader5.com/en/terminal/help/virtual_hosting/virtual_hosting_migration)
- [Broker integrations](https://www.metatrader5.com/en/brokers)
- [Bybit leverage interface](https://bybit-exchange.github.io/docs/v5/position/leverage)
- [Binance Futures trading interfaces](https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade)
