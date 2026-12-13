# AI execution and professional Signal Mode — implementation audit

Date: 13 December 2026, Africa/Nairobi. Owner: Hashi. Release branch: `codex/ai-origin-objective-execution-20261213`. [Release PR #305 and hosted checks](https://github.com/AbdiqafarHashi1/newhashibot/pull/305).

This is the PR #305 integration record. It supersedes the earlier same-day recovery notes that described an inaccessible, uncommitted implementation and disconnected asset/capital helpers. Those notes remain historical records; the missing source was reconstructed and integrated into this repository. Code is released through PR #305, with connected services left for the owner's separate setup stage.

**Follow-up:** [Execution capacity, exchange prop identity and storage](EXECUTION-CAPACITY-AND-STORAGE-20261213.md) corrects the remaining pending-entry/physical-ticket capacity gaps, adds the distinct CFT Bybit program and reduces duplicate/background writes. Its explicit preset/capital table and provider mapping supersede any broader interpretation of the original table below. Historical `CFT_2STEP` and `BRIGHT_2STEP` are MT5 crypto-CFD profiles; they are not interchangeable with a Bybit program.

## 1. Product decision implemented

All execution accounts use **original AI-generated opportunities only for new entries**. Existing rule-based execution producers cannot bypass that selection. Signal Mode has a separate hybrid policy: original AI opportunities plus existing strategy setups with a successful, current GPT approval. An unavailable reviewer does not silently approve an existing strategy.

GPT receives actual, timestamped market evidence and produces a structured conditional plan. Account brains run in ordinary code and decide whether that particular account can use it, at what size and with which declared management. One paid market analysis can serve multiple accounts and Telegram audiences. There is no GPT call per account, position-management tick, or observed TP/SL event.

Neither generated confidence nor the presence of an AI model establishes a win probability. This implementation supplies an additional opportunity source, conditional confirmation and account-specific decision making; it does not promise a constant number of valid setups or a measured improvement in profits.

## 2. Execution mode and provider audit

The table describes implemented software paths. Connected native receipts are collected in Phase 5 after deploying the matching database, functions and bridge.

| Product / selection | Implemented provider path | Account objective and stopping behavior |
|---|---|---|
| Crypto Personal | Binance and Bybit linear crypto adapters | AI-only; approved capital and risk policy, settled-profit reinvestment, margin/exposure limits, account-specific opportunity ranking. |
| Forex / Gold Personal | MT5 Personal bridge | AI-only; the same Personal objective with actual broker symbol, tick value, volume step, margin, cost and leverage evidence. |
| Crypto Prop — Phase 1 | Bybit prop policy or supported MT5 crypto-CFD program | Purchased first-phase target, remaining target, daily/overall loss room, trading-day conditions, concentration and current phase confirmation. |
| Crypto Prop — Phase 2 | Bybit prop policy or supported MT5 crypto-CFD program | Purchased second-phase rules; no automatic reuse of Phase 1 assumptions or synthetic phase transition. |
| Crypto Prop — Funded | Bybit prop policy or supported MT5 crypto-CFD program | Selected 2/3/4/5% booked-profit harvest, or verified provider reward requirements; new-entry stop retained until a reviewed eligible cycle change. |
| Crypto Prop — Instant | Purchased HYRO Instant on Bybit | Actual Instant program, native cycle and current loss cushion; 5% default harvest or selected stop/provider requirements; native payout locks and warnings retained. |
| Forex / Gold Prop — Phase 1 and Phase 2 | MT5 Prop with the selected supported FTMO/FundedNext profile and actual purchased terms | Verified phase, target, credited profit, trading days, loss limits, costs and program permissions. |
| Forex / Gold Prop — Funded | MT5 Prop | Selected harvest goal or provider requirements, verified cycle and payout state; entry stop does not assert a completed payout. |
| Forex / Gold Prop — Instant | MT5 Prop with supported Instant terms | Uses the actual Instant loss floor and payout cycle; carries the floor through review and withdrawal rather than resetting historical risk room. |

Supported plumbing is not a claim that every firm offers every account type, instrument, API or automated-trading permission. Setup binds the purchased product and exact native account. A missing contract or unavailable instrument produces a visible hold; there is no guessed generic prop preset.

The actual Cell47 and HYRO configuration functions now bind the correct account mode and canonical prop policy. The old strategy/rehearsal selectors are hidden for selected AI-only accounts. Existing strategy infrastructure remains available for hybrid subscriber signals and for managing historical positions under their recorded contracts.

## 3. What the brains decide

The common objective planner returns **take, reduce, wait, skip or pause**, with the reason, current evidence, selected opportunity, risk amount and management contract.

For evaluations it uses current credited progress and the purchased target, protects remaining loss room, and reduces risk when a suitable setup can complete the remaining objective at a smaller size. It distinguishes profit-target completion, all program conditions being met, and the provider confirming the next phase. It never marks an account passed just because an internal percentage was touched.

An optional owner control permits one suitable AI opportunity per missing provider trading day after the profit target is reached. This option defaults off. It requires verified profit above the target, caps risk within a bounded part of that cushion and ordinary limits, and reserves that day atomically across competing signals. It does not create a synthetic trade merely to increment a day counter.

For Funded and Instant accounts, 5% is the default selected cycle harvest. God Mode can select 2%, 3%, 4%, 5%, or verified provider reward conditions. A 2% owner stop can occur before the provider allows a payout; both statuses remain visible. A target stop is latched, so pressing Start does not silently reset the achieved objective. Reviewed cycle changes preserve historical records and applicable loss floors.

For Personal accounts, risk appetite remains an owner-approved setting. Account size changes usable capacity, minimum-trade feasibility, simultaneous positions and margin allocation. A small balance does not automatically justify a larger percentage loss.

## 4. Assets, source identity and capital bands

The owner controls one shared AI market roster. Accounts either inherit that roster for their market or select an explicit subset. The final usable universe also requires provider instrument support, purchased program permission, an admissible source-to-provider mapping, fresh quotes and an affordable minimum trade. The legacy strategy scanner's enable/disable switches are separate from the independent AI source.

Initial roster:

- Crypto: BTC, ETH, SOL, BNB, XRP, DOGE, ADA, AVAX, LINK, DOT, LTC, BCH, TRX, NEAR and PEPE, represented by their configured USDT symbols.
- Forex and metals: XAUUSD, XAGUSD, EURUSD, GBPUSD, USDJPY, GBPJPY, AUDUSD, USDCAD, EURJPY, USDCHF, NZDUSD, EURGBP, AUDJPY and GBPCHF.

These are configured candidates, not proof that every provider supports them. The first connected run can use a smaller owner-selected subset. Scalp/intraday discovery uses the enabled 5m, 15m and 1h evidence frames. The default generation ceiling is 48 requests per Nairobi day, with a fifteen-minute minimum interval, six symbols per pass and up to three plans per generation; these are ceilings, not traffic or signal targets. Shared allowance and evidence availability can permit fewer.

| Eligible Personal trading capital, USD equivalent | Reference maximum simultaneous positions | Reference maximum margin use |
|---|---:|---:|
| Up to $100 | 1 | 20% |
| Above $100 through $250 | 1 | 25% |
| Above $250 through $500 | 2 | 25% |
| Above $500 through $1,000 | 3 | 30% |
| Above $1,000 | 4 | 30% |

The effective limit is the lowest applicable owner, brain, provider and capital limit. These are caps, not a direction to fill every slot. A $100 account can be unable to support the provider's minimum volume or both exit children; that trade is skipped rather than rounded up beyond its risk budget.

Verified settled net profit can contribute an approved fraction to trading capital. Deposits, bonuses, floating profit and unreconciled withdrawals are not silently counted as reinvestable earnings. The existing profit-triggered risk-percentage increase cannot stack on top of this compounding policy.

Crypto accounts retain a durable native ledger rather than losing their original baseline after a short API lookback. Immutable cash/execution records, daily aggregates, complete page intervals and a separately wallet-reconciled frontier preserve that history. Normal Binance/Bybit monitoring maintains it even when GPT or new entries are paused. Repeated pages are deduplicated; conflicting records, missing prefixes and delayed wallet adjustments hold new admission until reconciled. A failed final balance match cannot permanently advance the verified cursor. Recovery never invents zero trading history or rebases an account automatically.

Crypto leverage is chosen only to fit an already permitted position within margin constraints, using the least sufficient allowed setting and native readback. It cannot increase the approved all-in loss budget. MT5 retains the actual broker-account leverage and uses provider-calculated margin; the bridge does not pretend to change account leverage independently on every trade.

## 5. Entry through closure

1. **Evidence and generation.** Fetch completed candles and identified source data; reserve shared API allowance; require a valid structured model response with a recorded generation receipt. An empty opportunity response is valid.
2. **Conditional watch.** Retain the exact AI thesis, setup family, direction, confirmation price, invalidation, stop, targets, expiry and maximum holding time. A watch is not an entry.
3. **Confirmation.** Require a later closed candle to satisfy the declared condition, then observe the next admissible entry. Expired, invalidated, stale, duplicate or excessively chased plans cannot enter.
4. **Account admission.** Require current source-program approval and revision, exact immutable plan, correct account/customer/provider scope, fresh provider/cost evidence and the account's current objective. An older active source plan cannot authorize a new entry after source settings are superseded.
5. **Selection and sizing.** Compare available eligible opportunities, select at most one for the account snapshot, calculate actual size and costs, check all exit minimums and reserve risk/margin/exposure atomically. Reload current evidence before another decision.
6. **Provider submission.** Use the native adapter with exact source, mapping, quantity and management. Uncertain submission remains reserved and reconciles; it is not blindly retried as a new order.
7. **Protection and partials.** `FULL_TARGET` has one full exit. `TP1_THEN_RUNNER` has the declared TP1 fraction and a fixed TP2 for the remainder, with optional break-even and an exact maximum hold. The adapter cannot invent a trailing policy. Protect actual filled quantity. Break-even waits for a native TP1 fill; a market price touching TP1 is insufficient to claim an account fill.
8. **Ongoing management.** Preserve native order/position identifiers, replacement-protection ordering, maximum hold and confirmed remaining quantity. One uncertain account must not starve unrelated managed positions. Pausing GPT or new entries leaves existing management intact.
9. **Closure and accounting.** Reconcile actual closing orders/deals and account observations. Preserve broker fees, funding/swap and applicable cash adjustments. A public source-price outcome is kept distinct from native account profit.

Pending entries retain their original expiry. Restart and duplicate-delivery handling recover recorded native state. Historical positions continue with their recorded management rather than inheriting a later AI setting.

The MT5 bridge has been updated as part of this release: immutable AI command fields, explicit market and exit structure, native margin and instrument evidence, protection/management, ticket/position identifiers and deal receipts. Deploy the matching Python agent in Phase 5; an old heartbeat alone is not proof of the updated contract.

## 6. God Mode and customer controls

Account controls show AI-only source, enabled/paused state, objective, harvest selection, inherited/subset assets, source mappings, approved Personal capital, current native evidence, latest planner decisions and reasons. Baseline review reads the native account and requires exact account/version confirmation. Saving is not reported successful until the UI reads back the actual saved policy. A stale edit cannot overwrite a newer control revision.

AI source controls provide Off/Shadow/Publish, market roster, scalp/intraday selection, frames, cadence, plan/request limits and approval expiry. Source updates affect new admission while existing positions keep their management. Baseline review leaves the account paused.

Telegram retains separate controls for new signals, conditional watches, TP1, TP2, SL, break-even, trailing/other management, expiry, cancellation, briefs, news, analysis, watchlists, education, recaps, promotions, TP1 images and Admin alerts. Busy day reduces optional content. Send-time permissions prevent muted queued work from replaying as a later backlog.

Customer execution controls retain the prominent Start/Pause experience and real plan/account status. Account/source/provider prerequisites determine whether a new entry is permitted. AI editorial content is Telegram-only; existing canonical customer signals and execution account information remain available through their appropriate website surfaces.

## 7. Professional Signal Mode and allowance

The new AI watch is connected to the signal lifecycle: the same immutable plan can become a confirmed signal or end as invalidated/expired. It is not an unrelated prose prediction. Activating this source disables the older independent prose-only scout so both do not spend allowance producing competing watchlists.

Hybrid strategy candidates require **REVIEW** mode and an explicit successful GPT approval before new subscriber admission. Shadow is diagnostic and does not meet that approval requirement; old reranking alone does not mean a strategy passed approval. Direction conflicts, occupied symbols, lifecycle and publication controls remain enforced.

AI can produce evidence-grounded explanations, scheduled market context, educational risk material and cited news research. Hosted web research is an explicit, separately controlled tool with costs; ordinary model calls do not acquire live market data by themselves. News does not replace the live candle/quote feed.

Free retains its own education/context and masked previews. AI and legacy previews share the existing daily sampling allowance. VIP outcomes report reference-price TP/SL/expiry states without inventing customer cash profits.

Only a verified named **TP1** can attach an optional rendered card, capped at **three images per physical Telegram room per Nairobi day**. Actual source prices and the same-room parent/text receipt are required. The renderer uses code and data rather than an image-generation API. TP2, stops and other outcomes remain text. Unknown media-delivery outcomes keep the quota reservation; duplicate retries cannot exceed the limit.

The API budget reserves cost before requests, reconciles reported usage, retains uncertain charges, and paces discovery by remaining usable allowance and days left in the configured credit period. Per-role, per-day and period caps remain binding. The previous $87 screenshot is not used as a hardcoded current balance. Configure the actual usable grant, expiry, model availability and current prices during setup. Source discovery, review and editorial share the paid allowance; sizing and position management do not.

## 8. Verification receipt

The release includes deterministic full-path authorization checks across Binance/Bybit Personal, MT5 Forex Personal, Bybit Crypto Prop Phase 1/Phase 2/Funded/Instant, MT5 Crypto Prop Phase 1/Phase 2/Funded, and MT5 Forex Prop Phase 1/Phase 2/Funded/Instant. Negative cases cover changed stops, disabled source, stale evidence and uncertain submissions.

Actual SQL fixtures install the reviewed source/execution migrations over their real predecessor functions. Mock model output passes through the actual local budget/receipt functions, lifecycle confirmation, private projection, owner controls, source authority, capital reservations, certified dispatch/claims, day-completion concurrency, baseline history, purchased HYRO mode binding and objective stop latches. Native provider/bridge tests use controlled transport evidence without submitting external orders.

Final local acceptance includes the durable archive and monitor integration:

| Check | Observed result |
|---|---|
| `npm run test:ai-execution` | **206 passed, zero failed**, including 7 actual archive SQL cases, 4 monitor cases and 16 archive runtime cases. |
| `npm run typecheck:ai-execution` | Passed. |
| `npm run typecheck:account-authorization` | Passed. |
| Full frontend TypeScript | Passed. |
| Full production build | Passed. |
| Edge Function dependency bundles | **40 passed, zero failed**; this is local bundling, not remote runtime execution. |
| Full native MT5 Python suite | **299 passed**. |
| Repository ESLint | Zero errors; 23 existing warnings. |
| Signal Mode regression suite | **115 passed**. |
| Other required release suites | Conditional, editorial/Telegram, Mission 2, Python, strategy, indicator and account/domain gates passed locally; the missing sparse-checkout fixtures were restored from Git and all 33 affected operations cases then passed. |

The hosted PR additionally runs the full migration chain on **PostgreSQL 15 and 17**, desktop/phone browser flows and the existing required release checks. The initial core migration rehearsal passed both database versions; exact final-head status and logs remain attached to [PR #305](https://github.com/AbdiqafarHashi1/newhashibot/pull/305). Merge requires those final checks to pass. No connected trade, real customer payment, GPT bill or Telegram message is implied by these fixtures.

## 9. Phase 5 — exact connected continuation

Use the existing project and [connected setup runbook](PHASE5-CONNECTED-SETUP.md). The owner has explicitly deferred activation in this engineering task.

1. Resolve the existing project's observed restoration requirements, then inventory its actual migrations, users, channel/provider IDs, cron jobs and flags. Reconcile historical records instead of replacing the project. Keep new-entry and publication workers paused while installing the matching release.
2. Deploy the missing reviewed migrations, including the source, execution-authority and native-ledger archive migrations, matching Edge Functions and bridge agent. Keep the normal scoped provider monitors running during entry pauses so native history and existing position management remain current. Verify Auth redirects, SMTP, owner/admin scope and the secure customer signup/invitation flow.
3. Store the dedicated OpenAI project key server-side, confirm grant balance/expiry/model access and price rows, configure the shared allowance, and run one bounded real response test. Do not paste keys into chat or frontend variables.
4. Verify crypto source coverage. Supply eligible OANDA account/token/feed identity for Forex/Gold, or configure the owner's MT5 market feed. OANDA access and Gold coverage must be checked; it is not an anonymous guaranteed free source.
5. Verify or rotate the Telegram bot token and reconcile Free, Crypto VIP, Forex/Gold VIP, Admin and test destinations. Check posting, join-request and membership permissions. Enable the intended content policies and source/reviewer settings with actual readback.
6. Confirm the manual M-Pesa recipient **0748895235** and WhatsApp handoff. Exercise receipt submission, owner verification, canonical subscription expiry, identity linking and separate room admission. Later Daraja activation remains a credential/callback/provider confirmation setup; manual review continues independently.
7. Add dedicated demo execution accounts and exact purchased program terms: account/server/environment, permissions, targets, daily/overall loss calculations, provider-day timezone, minimum days, payout and withdrawal rules. Read the provider's actual balance, equity, positions, pending orders and symbols. Preserve the original flat prop baseline before a seed trade changes its balance.
8. For MT5, install the updated agent alongside a logged-in terminal on the intended Windows host and verify its declared capabilities. After recording the original baseline, a fresh demo may need one small manually opened and closed seed trade in the relevant symbol/contract to supply actual broker fee/deal evidence; unknown fees are not assumed zero. Confirm the current native costs, margin and other evidence before starting automatic entries.
9. Observe one eligible AI entry, actual protection, permitted partial/BE or full target, maximum-hold handling and closure for each selected provider/mode. Exercise entry pause and an objective stop without disabling ongoing management. Record native order/deal IDs and current account state.
10. Complete a normal buyer journey from signup through payment recognition, Telegram identity and both VIP rooms to a real signal and subsequent same-room update. Then measure a full Nairobi day of channel volume, latency, failed/held jobs and API use before adjusting cadence.

Maintain the distinction between a source-price signal result, native provider execution and payout confirmation. Preserve all prior research receipts. This release does not rerun historical strategies or replace their measured results with an AI profitability claim.

## 10. Primary code and tests

- Source and lifecycle: `supabase/functions/_shared/ai-opportunity-{contract,generation,feed,lifecycle,runtime,publication}.ts`; `20261213120000_ai_opportunity_runtime.sql`.
- Account planning and source admission: `account-objective-planner.ts`, `account-objective-evidence.ts`, `ai-execution-admission.ts`, `production-account-authorization.ts`, `personal-capital-envelope.ts`, `ai-account-asset-eligibility.ts`.
- Atomic authority and administrative review: `20261213130000_ai_execution_authority.sql`, `ai-execution-admin.ts`.
- Native management: `ai-crypto-position-manager.ts`, `ai-crypto-native-venue.ts`, `mt5-phase-e-execution.ts`, `ai-reservation-{observation,runtime}.ts`, `mt5-agent/ai_managed_positions.py` and matching bridge ingestion.
- Durable native history: `ai-native-ledger-archive.ts`, `ai-native-ledger-monitor.ts`, `crypto-ai-objective-evidence.ts` and `20261213140000_ai_native_ledger_archive.sql`. Archive maintenance does not require a GPT call or a new opportunity.
- Owner surfaces: `AiExecutionAccountControls.tsx`, `AiOpportunityProgram.tsx`, `ScannerAiReviewPanel.tsx`, `TelegramHub.tsx` and account-mode controls.
- Acceptance: `tests/aiPolicy`, `tests/aiProvider`, `mt5-agent/tests/test_ai_*.py`, `tests/release1/phase4-fleet.spec.ts`, `tests/release1/professional-signal-program.spec.ts`.

### Official native-history references

- [Binance income history](https://developers.binance.com/docs/derivatives/usds-margined-futures/account/rest-api/Get-Income-History): bounded historical availability and page-based income retrieval.
- [Bybit transaction log](https://bybit-exchange.github.io/docs/v5/account/transaction-log): account cash records and the transaction-log page limit.
- [Bybit execution list](https://bybit-exchange.github.io/docs/v5/order/execution): native executions and cursor pagination.
- [Bybit Demo service](https://bybit-exchange.github.io/docs/v5/demo): Demo history availability differs from live. The archive conservatively requires continuity inside that retained window; unavailable older data stays explicitly unverified.

