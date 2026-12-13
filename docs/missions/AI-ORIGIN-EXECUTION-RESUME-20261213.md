# AI-origin execution implementation checkpoint — 13 December 2026

## Status and authorization

The owner approved implementing the full shared AI opportunity generator and account-objective planner, with AI-origin-only Personal and Prop execution. This is an implementation task, not another proposal or strategy-research campaign.

**The implementation is incomplete. Do not merge, deploy or enable this working tree as ready.** The shared executor disconnected and then reported OFFLINE during integration verification. This file is a durable recovery checkpoint; it does not contain or back up the uncommitted source files. No paid model request, Telegram post or provider order was issued during this implementation.

Repository: AbdiqafarHashi1/newhashibot.
Local checkout: /workspace/scratch/29b008480672/hashibot.
Local implementation branch: codex/ai-origin-objective-execution-20261213.
Starting commit: abfd211f74b4262558dcce609b11bf3d71111360 (merged PR 304).
All implementation edits described below were saved in the local working tree before the outage; they were not staged, committed or pushed. Preserve them. Do not reset or replace the checkout, overwrite other work, or claim this checkpoint has published them.

## Accepted product behavior

- Personal and Prop execution consume AI-origin opportunities only for new entries once an AI source policy has been selected. Disabled or malformed selected policies still prevent fallback to old strategies. Existing positions retain recorded protection and management.
- Signal Mode admits independently generated AI scalp/intraday plans and existing strategy setups only after required genuine GPT REVIEW approval. Old conflict groups remain unconditional holds.
- Fresh configured crypto, forex and gold feeds supply original candle evidence. GPT creates an immutable conditional plan; it does not need an existing strategy candidate. Feed acquisition rotates a bounded roster and must report actual coverage.
- A watch, confirmation, observed next-open reference, and subsequent TP/SL/expiry/invalidation events share the same immutable setup ID and plan hash.
- Shared paid analysis feeds many accounts. Code performs account planning, sizing, risk, protection, price watching and outcome detection; no additional GPT call is required for each account.
- Each brain evaluates available candidates together and returns TAKE, REDUCE, WAIT, SKIP or PAUSE with reasons. P1/P2, Funded, Instant and Personal objectives use current verified account evidence and the actual provider program.
- Management must be an implemented source-supported plan: FULL_TARGET or TP1_THEN_RUNNER, explicit fraction and optional break-even, fixed original levels, declared max hold. No implicit legacy trailing/profit lock or invented target.
- Telegram uses genuine sourced interpretation, risk education and accurate reference-price updates, without claiming account profit. Free stays populated; TP1 PNGs are deterministic, maximum three per actual room per EAT day.
- God Mode owns source/cadence/roster/publication choices, separate channel categories, and account decision/progress/headroom/actual management evidence.
- Shared remaining credit is paced over remaining actual credit-period days. Reservations and uncertain calls remain charged/reserved. Defaults remain OFF until connected configuration.

## Saved source implementation

### Independent generator, lifecycle and integration

New shared files:
- ai-opportunity-contract.ts: exact source/plan contract, business validation and canonical plan hash.
- ai-opportunity-generation.ts: paid shared Responses adapter, strict JSON shape, original conditional setup prompt, no quota.
- ai-opportunity-lifecycle.ts: WATCH/ARMED/ACTIVE/INVALIDATED/EXPIRED/CLOSED/DATA_GAP; future closed-candle confirmation, observed next open within 90 seconds, conservative ambiguous-bar outcomes, immutable TP1/TP2/SL and maximum hold.
- ai-opportunity-runtime.ts: actual Binance/forex reader acquisition, bounded rotating roster, durable claim-before-generation, exact lifecycle CAS, active reference projection.
- ai-opportunity-publication.ts: VIP/Free linked lifecycle rendering.

Changed market-scanner, conditional-watch, unified-arbitration, ai-generation, canonical-publication-runtime and subscriber-media-card to connect those paths. Independent generation replaces the standalone Scout watchlist when the integrated program is selected. Existing lifecycle management is intended to continue while admission/model work is paused.

Actual roster migration: 15 crypto assets (BTC, ETH, SOL, PEPE, XRP, DOGE, SUI, ADA, AAVE, TAO, BNB, LINK, AVAX, LTC, BCH with USDT references) and 14 forex/metals instruments (XAUUSD, XAGUSD, EURUSD, GBPUSD, USDJPY, GBPJPY, AUDUSD, USDCAD, EURJPY, USDCHF, NZDUSD, EURGBP, AUDJPY, GBPCHF). Configured does not mean every asset has a currently available feed or is reviewed every pass.

### Execution objective and evidence

New shared files:
- account-objective-planner.ts
- account-objective-evidence.ts
- ai-opportunity-execution-projection.ts
- ai-prop-account-evidence.ts

Changes span production-account-authorization, account-policy-authority, automatic crypto/Bybit/MT5 evidence, phase-d-execution-plan, professional-execution-planning, provider-outcome collection, Cell47 dispatch/authority, trading-domain routing, strategy plan and brain types.

Account source policy:
`{schema:'ai-execution-account/v1',source:'AI_ONLY',version,enabled,objective}`
with optional explicit SPOT-to-USDT_PERPETUAL or eligible SPOT-to-CRYPTO_CFD mapping and server-stamped official program terms.

Verified objective:
`schema:'verified-account-objective/v1'`, exact account/customer/currency/policy version, observed time, complete ledger, actual phase/cycle, credited profit/target, trading days, daily/maximum floors and risk headroom.

Planner result lives at decision_evidence.objectivePlan and includes source/plan versions, target progress, remaining target, risk headroom, risk choice, candidate ranking, exact management and reason codes.

Provider adapters:
- Personal and Phase 3 MT5 use authenticated snapshots/history.
- CFT/BRIGHT MT5 crypto reconstruct approved phase baseline, costs and current book from declared complete snapshot history.
- HYRO Bybit two-step uses signed transactions/executions, bounded phase-history reconstruction and the existing daily credited-profit cap.
- HYRO Instant uses its existing verified review, floors and conversion evidence.
- Unknown program terms, ledger gaps or source mappings return explicit setup/wait reasons, never fabricated zero values.

Known current bounds: generic crypto new-entry evidence requires a verified flat book; HYRO two-step reconstruction is bounded to 35 days. These limitations need honest God Mode reasons and do not establish universal multi-position support.

### Provider management

New ai-crypto-position-manager.ts is connected before legacy Binance/Bybit management. It uses persisted source-bound execution artifacts and actual native order/fill identities. It preserves declared target fractions, installs and verifies replacement protection before retiring old protection, closes at declared horizon, and journals ambiguous requests to avoid duplicate orders.

MT5 managed_positions.py and mt5-phase-e-execution.ts now carry immutable ai_management, exact partial fractions/holding horizon, declared break-even only, and cloud-bound management receipts.

Crypto management evidence:
execution_orders.raw_exchange_response includes certified_execution_plan_id, certified_execution_account_id, ai_management and ai_monitor.
ai_monitor contains state, command request/ack journal, entry_fill, tp1_fill, breakeven readback, close_reason, normalized close_receipt, protection_error and observed terminal evidence.
MT5 acknowledgments include ai_management and management_receipts in result_data, projected into mt5_account_execution_truth.last_provider_evidence.

### God Mode

New UI:
- src/components/operations/AiOpportunityProgramPanel.tsx
- src/components/operations/AiExecutionAccountPanel.tsx
- src/components/operations/AiExecutionProgramTermsFields.tsx
- src/lib/aiOpportunityProgram.ts
- src/lib/aiExecutionProgramTerms.ts

New shared admin handlers/contract plus phase-o-agents dispatch. Existing Telegram content route and selected Customer Fleet account route host the panels. Old strategy controls/presets disappear for selected AI_ONLY accounts. Exact save acknowledgment and independent readback are required.

RPCs:
- admin_ai_opportunity_program_overview(p_actor)
- admin_save_ai_opportunity_program(p_actor,p_expected_version,p_policy)
- admin_ai_execution_account_overview(p_actor,p_execution_account_id,p_customer_id)
- admin_save_ai_execution_account_policy(p_actor,p_execution_account_id,p_customer_id,p_expected_version,p_policy)

Official program terms are entered explicitly from a verified HTTPS source. Current profile revision and phase come from the server. Terms include loss limits, target, minimum days, day-credit basis and explicit news/weekend rules; server stamps account/customer/policy/currency/actor/time. Strict limits are below 100%, funded target is null, and ENTRY_DAY profitableDayMinimumPct is null.

## New migrations saved locally

All created with real Supabase CLI migration-new; do not edit older deployed migrations.

1. 20261213055207_ai_origin_opportunity_program.sql
   Program/roster/run/plan/event/free-sample tables; service/admin controls; claim/finish/CAS/publication proof. Defaults OFF. Actual paid ledger binding, unchanged-source dedupe, preserved plan hashes and pre-outcome Free sampling.
   Two discovered SQL errors were fixed and retested: CASE comparison parentheses and local plan variable versus plan column ambiguity.
2. 20261213055549_ai_origin_shared_budget.sql
   New generation operation and shared daily pacing, including web research; retained reservations.
3. 20261213055707_ai_strategy_admission_review.sql
   REVIEW mode: exact per-candidate approval/rejection/hold, approved subset ranking, conflicts held and no baseline fallback when approval is mandatory.
4. 20261213055828_ai_origin_execution_authority.sql
   AI-only account source selection; admin CAS; source-bound reference projection; objective/enrichment loader; authoritative commit/entry/claim routing; Cell47 old-source exclusion; selected-account START after shared health/payment/brain/acknowledgment/reconciliation gates.
   Latest edits add strict official-term semantics, missing-artifact/decision checks, and actual management receipt joins. **Not yet integration-tested.**
5. 20261213060217_ai_opportunity_publication.sql
   Canonical AI lifecycle categories, correct channels/Free sample guard, TP1-only parent/source proof and existing per-room cap integration. **Not yet integration-tested.**

## Verification receipts before outage

These are controlled local tests, not production or broker proof. Counts overlap between combined runs; do not sum them into a unique grand total.

- Core independent opportunity contract/generation/lifecycle and REVIEW checks: 48/48 reported passing.
- Provider management combined TypeScript run: 69/69 passed.
- MT5 Python management: 20/20 passed.
- Subsequent focused provider/MT5 run: 16/16 passed (12 provider, four MT5).
- Shared affected module typecheck passed.
- Admin/contract tests: 10/10 passed.
- Program plus REVIEW actual-migration PGlite tests: 19/19 passed (17 subcases plus two parents). Actual reservation/settlement, admin scope, CAS, immutable lifecycle, Free sampling, source binding, shared pacing and exact review admission tested.
- Execution planner/routing/authorization: eight planner, three routing and three new production cases passed. A combined run also passed 32 existing evidence/authorization regressions; frozen-context mutation in a new case was fixed and three new cases reran green.
- Late final-adoption, quantity-normalization and provider-ledger additions remain unverified.
- Frontend TypeScript passed before final terms-helper extraction. Later sessions exited but output was lost with disconnection. Browser fixtures exist but were not run locally.
- Root focused typecheck of ai-opportunity-runtime, ai-opportunity-publication and subscriber-media-card passed before later changes.
- Native full migration chain on PG15/17, final SaaS/browser CI, final integration and exact release are still outstanding.

## Exact resume work — do not skip

### Known blockers or incomplete joins

1. Free WATCH currently interpolates raw AI thesis. A thesis may contain private levels, so replace it with fixed generic conditional-watch copy. Add text/PNG tests proving private levels do not leak.
2. Strengthen persisted/loaded AI state validation: entry geometry, original stop/TP1 bounds, maximum chase, source/event/version/level correspondence. Active transition checks already exist; loading a record must not bypass them. Bind TP1 media to actual tp1Reached and valid parent/current state.
3. Update God Mode management-receipt parser and view to the latest SQL envelope:
   `{provider,opportunity_id,plan_hash,state,entry_fill,tp1_fill,breakeven,close_reason,close_receipt,commands}`.
   Fill/BE/close/commands are objects or null. Current old action-row parser safely shows unavailable but is unfinished.
4. Write/run actual 55828 and 60217 integration harnesses. Dynamic function patches must match the actual latest definitions and real schema. Existing starting fixtures: tests/operations/support/customerReleaseDatabase.ts, customerOwnerRelease.database.test.ts, ownerForexTrial.database.test.ts, hyroInstantEvidence.database.test.ts, and subscriber-media SQL fixtures.
5. Root execution migration START branch, actual provider quantity/readback joins and final claim wrappers require validation. Preserve environment, payment, consent, current brain, provider health and all protective-management paths.
6. Execution agent still needs durable BLOCK handling for absent current objective/context, exact source maxHoldingSeconds binding (reuse immutableAiManagement), and final adoption/provider-ledger/runner-quantity regressions.
7. Prevent independent AI new admissions from conflicting with already open legacy/native watches/positions. Current direction blocks new legacy/native candidates on existing AI symbols; reverse occupancy check remains to be implemented. Existing watches must continue their lifecycle.
8. Connect bounded fresh news/calendar context to original discovery. The generator accepts ReviewEvidence but runtime currently passes none. Reuse admittedScannerNews and actual recent hosted-research receipts with explicit SEARCH_ASSISTED_SUMMARY provenance; never mislabel a generated summary as retrieved article text or use a URL as proof of retrieval. Permit WEB_RESEARCH context explicitly if added. No fabricated real-time internet access.
9. A projected ACTIVE entry expires at min(original plan expiry, confirmation close +90 seconds). Existing conditional-watch and account-authorization cron jobs are both one minute, but order can cost a minute. Add one bounded immediate internal authorization/drain after successful projection, using the existing authenticated internal endpoint. Do not extend evidence expiry or require another GPT call.
10. Review FULL_TARGET terminal reference status mapping so its single TP1 completion does not become a misleading TP2 result.
11. Add all new pure AI suites to the required test workflow; update source-text assertions that legitimately changed with integrated Scout ownership.
12. Run scoped typechecks, lint, runtime/publication/management/account regressions; then native PG15/17 migration rehearsal, SaaS and browser gates. Fix actual failures. Do not rerun historical economics or large strategy research.
13. Update docs/missions/MISSION-1-STATUS.md, docs/research/EXPERIMENT-REGISTRY.md and Phase 5 runbook with an engineering checkpoint and honest readiness boundaries.
14. Commit/push the exact tested tree, open/complete PR, merge and verify exact production frontend deploy only when required gates pass. Supabase backend deployment is a separate later connected step. The user has authorized finishing and merging; do not ask for the same approval again.

### Ownership before outage

- Root: runtime/scanner/conditional-watch/canonical joins, 55207/55549/55828/60217 SQL, integration/release.
- customer_auth_launch: account planner/evidence, provider routing/final adoption and new tests/aiExecution.
- verify_repo_readiness: core generator/lifecycle/REVIEW (complete), provider management (tested), next narrow publication/state/media fixes.
- phase4_business_ui: UI/admin contracts, program/REVIEW DB tests (passed), next management receipt parser and 55828/60217 integration harness.

Do not launch concurrent edits to the same files when resuming. Re-read current working tree first.

## Production and Phase 5

Supabase management API was rechecked during the outage on 13 December: existing project uqiwbzfcntlcyyewawfc is still INACTIVE. No database migration or function deployment was attempted while inactive. The owner reported invoice payment; do not claim the invoice remains unpaid. The earlier recorded restore error was a 2.0 GB database too large for the current Free organization. Resolve restoration without deleting history or buying a new plan without authorization.

Restore/reconcile old providers/channels/schedules first, with old heavy work paused, then deploy matched migrations/functions and configure secure server-only OpenAI key, actual balance/expiry/models, bot/webhook/permissions/channel IDs, feeds and bounded schedules. Verify the real buyer signup → payment → subscription → Telegram link → correct VIP → signal → update journey. Price-reference tests are not broker fills or proof of profitability.

Latest manual payment/WhatsApp number remains 0748895235. Automatic Daraja onboarding remains a later credential-dependent setup.

No API grant was consumed by paid HashiBot model calls in this implementation session. Normal ChatGPT task usage is separate.
