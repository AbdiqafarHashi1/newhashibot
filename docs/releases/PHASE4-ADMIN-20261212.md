# Phase 4: God Mode admin and frontend release

Date: 12 December 2026, Africa/Nairobi.

Base: merged customer-readiness PR #297, `08c9309450bddd31dd582912a119e26ed41294c4`. Release branch: `codex/phase4-god-mode-release-20261212`.

## Owner direction and release boundary

The owner asked to finish the remaining work, deploy, and then purchase/restore Supabase before connected setup. The recalled Phase 4 plan is the existing seven-workspace admin UI. Supabase activation is the next step after this frontend release, not a replacement for Phase 4.

This release improves the existing routes, branding and authenticated controls. It does not create a second console, claim the inactive backend is operating, start accounts, send channel messages or replace economic research with UI success. Existing owner approval of customer demo/live strategy availability remains valid; account identity, provider permissions and normal risk/protection checks still apply to actual execution.

## Workspace coverage

| Workspace | Existing route | Resulting behavior |
|---|---|---|
| Command Center | `/admin/launch` | Business overview, six trading-mode entry points, current bounded observations, Signal readiness, collapsible setup and explicit global strategy-source activation. Shared source activation is not an account START. |
| Signals & Scanner | `/admin/operator/signals` | Crypto or Forex/Gold scope, published lifecycle journal, strategy/watchlist controls and current activation-readiness report. Shared scanner actions remain visibly global. Telegram delivery requires recorded transport acknowledgement. |
| Prop & Execution Fleet | `/admin/customer-fleet` | Server-side mode/provider/environment/stage/customer/account scopes, bounded pagination, selected account snapshot, strategy selection, risk/provider-program controls, account-specific start and pause requests. |
| Providers & Onboarding | `/admin/providers` | Scoped account directory and onboarding, current selected-account readback, provider/bridge links, bounded per-page counts and explicit read errors. |
| Telegram Hub | `/admin/telegram` | Channel destinations, agents/editorial controls and shared Signal readiness, with strategy-specific management descriptions and correct Free level masking. |
| Customers & Access | `/admin/customers` | Actual Free/VIP/execution product codes, recorded-grant grouping, execution-account summaries and customer/account links into the fleet, providers and commerce. Recorded grants do not override canonical access checks. |
| Payments & Commerce | `/admin/commerce` | Recent payment records, pending and expiry counts, confirmed receipts separated by currency, customer-scoped records, global checkout settings clearly identified. |

Six trading modes are Crypto VIP; Forex & Gold VIP; Personal Crypto; Personal Forex & Gold; Crypto Prop; Forex & Gold Prop. Prop scopes expose Evaluation/Verification, Funded and Instant. Native Cell47 Crypto Prop on MT5 is classified as Crypto Prop. System & Diagnostics retains the existing health, resources, audit, emergency, Strategy Lab and AI Agents routes.

## State and authority behavior

- Invalid scope links do not silently become unfiltered queries. Ownership and mode filters apply before pagination.
- Changing a customer/account/page discards stale account presentation. Delayed old responses cannot replace current scope or cancel a newer read.
- Failed reads display unavailable state. Successful mutations followed by failed readback say that the server accepted the request but the current state could not be reread.
- Starting an account is represented as a recorded request, not as proof of a connected runner, order fill or investment return.
- Strategy approval loads are bounded and retryable. Saved account selection and global source activation have different scopes.
- Signal readiness is authenticated and read-only. It reports current source/strategy, feed, channel, schedule and editorial prerequisites, includes freshness, and does not enable any service.
- No automatic recurring polling is introduced to repeatedly call an unavailable backend.

## Operational repairs included

The open breadth-research PR #298 remains separate. Only reviewed operational fixes were carried from it:

1. Editorial deferral and readiness work from `a5b61682b27e38c89e8ad2c62364a1a99730f088`: a channel cooldown does not consume a Telegram transport attempt before sending; queued content rechecks the current bound approval, destination, campaign, role and quiet hours; recurring approvals and Free guidance have bounded current validity; content classification and strategy-management descriptions are corrected.
2. Native Cell47 lifecycle repair from `91929748cbf23064bcdb1e5a3de5c6c565eeb1b1`: TP1 partial confirmation, breakeven confirmation and trailing retain separate persisted stages, so a delayed TP1 event cannot skip the breakeven transition.
3. Optional owner-approved Gold RSI trailing: remove the redundant demo-only check from the existing protected execution path. Account identity, bridge, exact policy, live permission, risk, single-child, holding and protection checks remain in force. Tests cover an authorized live path and rejection without permission.

The research branch's entry-default changes from `963b5a82` are not carried. No new backtest, entry nomination, research completion or profit claim is made by this release.

## Verification

Local checks and the final PR's exact-head CI results provide the release evidence. Browser tests use authenticated deterministic fixtures; they do not contact an exchange, send Telegram content or certify the inactive Supabase deployment.

Local results before opening the release PR:

| Check | Result |
|---|---|
| `npm run typecheck` | Pass after all UI changes. |
| Affected frontend/library ESLint | Pass, zero errors or warnings. |
| `VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_hashibot_browser_fixture npm run build:web` | Pass. Fixture build is for browser tests only; production uses Netlify's existing configured build environment. |
| `npm run check:edge-bundles` | 39 passed, zero failed; external runtime imports are not executed by this check. |
| `npm run check:supabase-activation` | Migration identities, function import closure and schedule-source checks pass; remote state is explicitly unverified. |
| `npm run audit:admin-surfaces` | Pass, 72 routes and 144 page/operations surfaces inventoried. Static inventory is not runtime certification. |
| Combined focused TypeScript/SQL tests | 64 passed, zero failed/skipped/cancelled. Includes editorial database behavior, all 109 approved strategy/instrument publication routes, account authority, mode scopes, business projections and Gold execution authority. |
| Focused native Cell47/ATR lifecycle tests | 29 passed. |
| `git diff --check` | Pass. |

The 22 new Phase 4/provider browser scenarios run for desktop and phone (44 cases), alongside the existing browser suite in the PR workflow. Local browser launch was unavailable because `/usr/bin/chromium` had no browser binary; the Playwright download returned HTTP 403. Those local attempts did not reach the application and are not browser passes. The existing GitHub browser job is the required execution environment. The final PR's exact-head results also record the full engineering checks and PostgreSQL 15/17 migration rehearsals; consult those results before merging.

The combined focused command was:

```sh
node --import tsx --test --test-concurrency=2 \
  tests/conditionalSignals/intelligenceDelivery.test.ts \
  tests/telegram/editorialDeferral.database.test.ts \
  tests/operations/connectedDemoPart2.test.ts \
  tests/operations/launchOverview.test.ts tests/operations/adminPurpose.test.ts \
  tests/operations/phase4Business.test.ts tests/operations/phase4FleetScopes.test.ts \
  tests/operations/phase4SignalWorkspace.test.ts tests/operations/phase4AccountAuthority.test.ts \
  tests/telegram/signalModeReadiness.test.ts tests/operations/telegramHub.test.ts \
  tests/mt5/phaseEExecution.test.ts
```

## Exact continuation after frontend publication

1. The owner restores billing for the existing Supabase project `uqiwbzfcntlcyyewawfc`. Do not create a replacement project or claim restoration from a successful frontend build.
2. Reinspect the project's actual status, migration history and deployed source. Follow `docs/release1/DEPLOYMENT_RUNBOOK.md` and the reviewed activation tooling. Resolve any drift explicitly.
3. Apply only the reviewed missing migrations in order. This release adds `20261212160000_signal_editorial_readiness.sql` after the customer-availability and native-certification migrations. Its service-only RPCs must exist before matching editorial/readiness callers are deployed. The migration does not enable cron jobs.
4. Deploy the matching reviewed Edge Function set and update the native MT5 runner before relying on the Cell47 and Gold repairs. The frontend deployment alone cannot publish either component.
5. Configure and verify the actual provider identities, secrets, data feeds, customer products/payment settings, Free/Crypto VIP/Forex & Gold VIP destinations, permissions and approved editorial content through the existing authenticated workflows.
6. Check connected end-to-end receipts: signup and payment/access; scanner to confirmation to intended channel and outcome; selected account to provider and protected position lifecycle. Preserve the purchased prop firm's exact account contract and payout evidence.
7. Enable only the intended channel schedules and explicitly selected pilot accounts. Record the owner-approved account/environment and actual results. A saved configuration, fixture pass or accepted START request is not a broker execution receipt.

Netlify target: `hashibot`, site `ef1da5dc-518b-4a12-a517-b5e788e55ecc`, via its existing Git deployment. Supabase migrations/Edge Functions and native-runner installation are deliberately outside this frontend publication.
