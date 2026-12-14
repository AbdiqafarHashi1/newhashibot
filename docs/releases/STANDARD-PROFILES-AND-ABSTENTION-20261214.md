# Standard trading profiles and deliberate abstention

Date: 14 December 2026, Africa/Nairobi. Branch: `codex/signal-execution-personalization-20261214`. Base: confirmed main `6188ce67c6ffc015eabe8748f9e80bb89bb9b27a`.

**Merged receipt:** [PR #307](https://github.com/AbdiqafarHashi1/newhashibot/pull/307) merged as `b23bb4fafaf4b919a246565cee2901c935a644a5`. Hosted AI `49223754897`, PostgreSQL migration `49223754895` and SaaS/browser `49223755010` succeeded, including 184 browser tests. The [focused coverage and paused profile editor follow-up](FOCUSED-COVERAGE-AND-PAUSED-PROFILES-20261214.md) supersedes this release's fixed-catalog, six-symbol rotation and default-abstention details. The initial holding limits and original verification below remain historical receipts.

## Decision and implementation status

The owner approved one standard trading profile per mode, shared by every customer using that mode, with discovery and execution management working from the same contract. This release implements that decision. It supersedes the unimplemented findings in the [earlier personalization audit](SIGNAL-EXECUTION-PERSONALIZATION-AUDIT-20261214.md).

These are initial engineering defaults chosen to fit supported execution behavior. They are not experimentally established optimal holding periods, a measured AI selection edge, or a promise of a particular monthly return. No market backtest, paid model request, Telegram message or provider order was performed for this implementation. Gold Personal EA research remains stopped and private.

The existing Supabase project returned `INACTIVE` again during this work. Local source integration is complete only when its verification below passes; hosted deployment and connected operation remain separate. There was no project restoration, billing change or remote migration application.

## One profile per mode

The canonical revision-1 catalog has five modes, with separate Crypto and Forex/Gold variants. Account mode and market select the profile; customers do not choose a different trading-style preset within a mode.

| Mode | Crypto maximum hold from entry | Forex and Gold maximum hold from entry |
|---|---|---|
| Signal Mode | Scalp 1 hour; Intraday 8 hours | Scalp 1 hour; Intraday 6 hours |
| Personal | Scalp 2 hours; Intraday 12 hours | Scalp 1 hour; Intraday 6 hours |
| Prop evaluation | Intraday 12 hours | Intraday 6 hours |
| Funded | Intraday 8 hours | Intraday 4 hours |
| Instant | Intraday 4 hours | Intraday 4 hours |

These are ceilings. Each opportunity declares its own duration at or below the appropriate ceiling, and its original stop/targets can close it sooner. Evaluation retains a longer intraday window; Funded and Instant use shorter maximum exposure windows. Shorter holding is not assumed to improve returns. A later evidence-based change must revise the shared catalog and preserve existing positions' original management.

Original AI generation uses 5m/15m observations for Scalp and 15m/1h for Intraday. Swing is not supported in this original source. The previously reproduced 5m original-AI Intraday mismatch is closed through a shared generation/admission contract. Historical immutable plans remain readable for management.

Source: [canonical profiles and quality policy](../../supabase/functions/_shared/ai-consumer-profiles.ts).

## Shared research with explicit consumers

The service reads actual enabled subscriber destinations and running, healthy execution accounts, intersects their market/asset selection with the owner roster, and groups them into the relevant standard profiles. GPT receives those profiles and their admitted symbols. It does not receive individual account IDs, balances or a demand to hit a customer's profit target.

The same immutable plan can name several compatible profiles. A six-hour Crypto Intraday plan can fit Personal, Evaluation, Funded and Signal Mode limits; it cannot be turned into a four-hour Instant plan after generation. A compatible profile still must be explicitly named in the source binding. The account independently decides whether the plan fits current capital, provider instruments, loss room, phase, positions, reservations and permissions.

There is no production model request when there are no eligible consumers or no compatible observations. SHADOW has an explicitly marked diagnostic scope, separate from production demand. A missing or inconsistent consumer read holds the request rather than defaulting to every mode.

Sources: [consumer demand](../../supabase/functions/_shared/ai-consumer-demand.ts), [discovery runtime](../../supabase/functions/_shared/ai-opportunity-runtime.ts), [generation contract and prompt](../../supabase/functions/_shared/ai-opportunity-generation.ts).

## How a request can end without a signal

1. The structured decision allows zero plans and sets `NO_OPPORTUNITY` as the default. Empty analysis is successful. There is no posting minimum, trade quota, catch-up requirement or instruction to serve every profile.
2. The model receives completed source candles and derived facts. It must abstain on weak, missing, mixed or unsuitable evidence. Evidence is data, not instructions.
3. The parser checks exact consumer scope, market, track, holding limit, evidence identity, management and trade geometry. Malformed or unsupported output is held; the service does not call GPT again to obtain a replacement trade.
4. The database saves an empty result as a completed decision. It independently checks the canonical profile catalog and consumer/evidence scope before a paid-generation claim can proceed.
5. Compact per-observation claims prevent repeated paid review of identical candles, including after a batch, roster, profile, cadence or policy change. A mixed batch drops already reviewed observations before the model call. Atomic database claims handle overlapping concurrent batches.
6. A valid conditional plan still waits for a future completed candle to confirm it. Existing evidence cannot confirm a new plan retroactively. Entry expiry and the chase limit remain enforced.
7. Publication and account admission recheck the current profile. A plan that passed discovery does not gain permission to enter every account or appear in every channel.

The minimum weighted target distance is 1.5R. A half-at-TP1 runner requires at least 1R to TP1 and 2R to TP2. Chase is capped at 0.25R; stop distance must be 0.5–4 observed ATR and target distance no more than 12 ATR. Actual account entry planning requires at least 1R after its measured cost/chase adjustment. These are geometric admission limits, not expected returns or win probabilities. The prompt explicitly prohibits moving targets or stops merely to pass them.

Subscriber-facing original-plan text also rejects unsupported profit guarantees, risk-free claims and asserted win rates/confidence scores. That guard prevents a particular kind of misleading output; it does not establish that a plausible technical explanation is correct.

## Management and the execution brain

Original AI plans use one of the existing supported contracts:

- `FULL_TARGET`: close the declared full position at its one target.
- `TP1_THEN_RUNNER`: close the declared half at TP1, then protect the remaining runner at break-even after an actual TP1 fill, with its original TP2 and maximum hold.

The preferred runner remains optional when the evidence supports a full target. The engine cannot silently change fractions, targets, holding period or management to fit a small account or a different profile. Provider capability, minimum sizes, margin, current quotes and permitted risk remain separate checks. Existing account financial limits and owner-selected harvest objectives are unchanged.

New account admission records its profile, revision and suitability reasons. Final database authority rechecks the account's actual current mode and the immutable source binding. Profile or mode changes revoke new-entry eligibility; they do not rewrite already-open positions.

The reproduced ranking defect is also fixed: an occupied-symbol candidate with a higher nominal reward can no longer consume the chosen slot ahead of an admissible alternative. Candidate preflight reasons enter ranking, while account-wide PAUSE and phase/harvest stop decisions keep precedence.

Sources: [account admission](../../supabase/functions/_shared/ai-execution-admission.ts), [objective planner](../../supabase/functions/_shared/account-objective-planner.ts), [profile migration and final authority](../../supabase/migrations/20261214052337_ai_standard_profiles.sql).

## Existing strategy lane and channel delivery

Signal Mode remains hybrid: original AI opportunities plus GPT-approved existing strategy candidates. The legacy candidate path now carries a code-owned profile receipt containing its actual frame, numeric maximum hold and unchanged native management.

Bounded native frames such as 30m or native 5m Intraday remain valid when their real frozen contract fits Signal Mode. This does not weaken the separate original-AI frame rule. Unknown, unbounded, Swing and overlong new candidates are held. Their labels are not parsed to guess a duration, and their original exits are not rewritten.

Conflicts are resolved on the complete original proposal set before unsuitable candidates are removed. An all-held or conflict-only batch makes no model call. GPT can hold every remaining candidate in one request. The final coordinator and SQL delivery gate independently reject a missing or incompatible profile, including new conditional/watch publication and Free previews. Existing delivered-parent lifecycle outcomes retain their original authority.

Sources: [Signal profile receipt](../../supabase/functions/_shared/signal-consumer-profile.ts), [review runtime](../../supabase/functions/_shared/scanner-ai-review-runtime.ts), [arbitration](../../supabase/functions/_shared/vip-engine/unified-arbitration.ts).

## Owner controls and deployment boundary

The source panel shows the standard holding table, deployed catalog verification and current consumer scope. Account controls show their derived profile. Profiles are read-only product behavior, not extra customer settings.

Readiness now checks the independent original-source program, current profile catalog, actual consumer demand, strategy reviewer, provider/model pricing, key, role and allowance. Legacy scanner SHADOW does not pause original AI discovery. A missing profile deployment prevents enabling discovery, while the emergency OFF/pause action remains available.

The additive migration is `20261214052337_ai_standard_profiles.sql`, created with the Supabase migration CLI. It follows the actual Dec13 opportunity, authority, native-ledger, capacity/storage and exchange-prop migrations. It adds a service-only catalog, consumer-demand RPC, compact observation claims and current-profile wrappers. Renamed predecessor functions are revoked from public, authenticated and service roles; only guarded entry points are exposed. Old delivered plans retain lifecycle management.

Deploy the reviewed migration with matching Edge Functions and frontend. This release does not change the MT5 worker contract, but the previously released Dec13 bridge and provider-capacity updates remain prerequisites. The database and matching functions must precede profile enablement; the frontend alone cannot activate it.

## Verification evidence

- Combined AI policy, account, provider and actual local PostgreSQL migration suites: **297 tests passed**, including all nine current-profile SQL cases and the malformed-evidence-scope regression.
- Full VIP engine suite: **121 tests passed**, including legacy/native management preservation and profile-aware arbitration.
- Signal readiness and operations workspace checks: **18 tests passed**. Browser coverage separately exercises the new control labels and deep links.
- Strict AI execution TypeScript and all **40 local Edge bundles passed**.
- Final frontend TypeScript and production build passed after the independent-source status and strategy-label corrections.
- Local Playwright could not start: the installed Chromium wrapper lacked its binary, and the official browser download returned HTTP403. No local browser success is claimed. The existing hosted pull-request browser gate is the intended independent verification path.

Model responses, provider replies and Telegram responses in these tests are fixtures. Actual PostgreSQL functions and predecessor migrations execute locally. These tests prove behavior at the exercised code/SQL boundaries, not live model opportunity quality, market-data permission, broker fills or trading performance.

Reproduce the combined gate with `npm run test:ai-execution`; the legacy/hybrid suite is `npm run test:signal-mode`. Readiness checks use `node --import tsx --test tests/telegram/signalModeReadiness.test.ts tests/operations/phase4SignalWorkspace.test.ts`. Run `npm run typecheck`, `npm run typecheck:ai-execution` and `npm run check:edge-bundles` for the respective source gates. The browser gate builds with the existing test-only Supabase fixture key; that build is not a deployment artifact.

## Exact connected continuation

1. Finish source review and the normal pull-request gates. Preserve Gold Personal's private stopped branch and all research receipts.
2. Restore the existing backend only under the actual agreed service/billing terms, then wait for `ACTIVE_HEALTHY`. Read the live migration history and installed functions before applying missing reviewed migrations.
3. Reconcile original AI, legacy scanner, reviewer, subscriber delivery and account entry controls separately. Keep new entries paused during deployment; do not stop established position-management monitors merely to pause discovery.
4. Apply the reviewed predecessor chain and this migration, then matching functions/frontend. Verify catalog revision, demand, independent switch readbacks, actual selected model/key/pricing and allowance.
5. Collect bounded connected evidence for abstention, one suitable conditional plan, expiry, future-candle confirmation, intended-room delivery and account rejection/acceptance. Capture actual provider management receipts separately. Never fabricate a market opportunity to complete the rehearsal.
6. Measure opportunity selection, confirmation rate, holding duration, drawdown and net outcomes per profile before claiming improved returns or replacing these initial limits with a purported best configuration.

The full customer and provider setup checklist remains in [Phase5 connected setup](PHASE5-CONNECTED-SETUP.md).
