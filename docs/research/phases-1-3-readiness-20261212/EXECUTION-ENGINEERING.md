# Customer execution authority — engineering checkpoint

12 December 2026, Africa/Nairobi. Continuation of merged PR #296. This checkpoint records local source changes and disposable-fixture verification. It is not deployed backend or broker evidence. Supabase activation remains deferred to Phase 4.

## Change

The ordinary execution route previously required a measured promotion and a nonempty qualified set. The separately approved Forex/Gold and Crypto profiles were selectable only through narrower research/demo or private owner paths. Customer availability now has its own immutable, source-bound authority: `OWNER_APPROVED_EXTERNAL_TEST`, version `2026-12-12`, with performance status `EXTERNAL_TEST_REPORTED_NOT_INDEPENDENTLY_VERIFIED`.

The 36 literal release rows in `20261212130000_customer_owner_approved_releases.sql` exactly match `owner-approved-execution-catalog.ts`. The shared validator checks strategy version, symbols, timeframe, frozen parameters, numerical settings, product, account mode, environment, configuration fingerprint and current approval state. No measured promotion, qualified-set entry or return is created.

| Generic customer route | Retained approved configurations in live selection |
|---|---:|
| Binance Personal | 16 |
| Bybit Personal | 16 |
| MT5 Personal | 18 |
| MT5 Prop Evaluation | 17 |
| MT5 Prop Funded | 17 |
| MT5 Prop Instant | 14 |

These counts describe supported configuration choices, not simultaneous positions or independent profitable strategies. Crypto Prop remains on its native firm-aware Cell47 route. Gold Turbo has its own native configuration and finite execution lease.

## End-to-end contract

Admin selection uses the source-approved catalog and saves paused. `admin_set_owner_approved_strategies` retains ownership, Admin authority and compare-and-swap protection. Replacing a private owner profile requires an explicit UI choice; the transaction rejects unresolved native execution, removes the old profile, invalidates its pending entries and records an audit event. It does not close positions or start execution.

START keeps the existing paid account binding, Brain assignment, risk acknowledgement, provider health, reconciliation, paired-terminal and live-permission checks. The new `customer_execution_owner_approvals` binding records account identity, mode, environment, policy version, configuration fingerprint and exact release IDs independently of economic qualification. A native Personal Gold Turbo selection can pass START without an unrelated generic qualified set; its configuration and native lease still govern entries.

The canonical loader returns current owner authority and binding validity. Account Brain authorization and dispatch adoption recheck that authority and the exact frozen strategy plan. SQL commit rejects a different plan, stale evidence or excessive risk. Revoked release rows and changed account selections invalidate new entry authority. Existing measured and private-owner routes remain separate and retain their tests.

Customer Readiness shows source availability, the selected configurations, account control and the reported external-testing status. Admin controls expose current approved choices, source-approved defaults, explicit private-profile replacement and native CFT/Bright engine selection. The existing aggressive Crypto demo shortcut now accepts its exact approved source configuration. The Instant action also now imports its actual validation helper.

## Verification recorded at this checkpoint

- 6 tests: `ownerApprovedReleases.test.ts` and `customerOwnerRelease.database.test.ts`. Actual production SQL functions apply to PGlite and exercise customer selection, all four Forex modes, START, load, commit, revocation, private replacement, Gold Turbo, payment denial and missing/revoked live permission.
- 23 tests: `customerOwnerAuthorization.test.ts`, `productionAuthorization.test.ts`, `ownerForexAuthorization.test.ts`, `ownerForexTrial.database.test.ts`. They exercise actual Brain sizing and current dispatch truth, research provenance, live permission and lower risk caps, loss locks and preserved private authority.
- 30 tests: selection presets, unsupported Prop modes, account strategy SQL, Gold Turbo Admin/lease regressions, and `ownerApprovedScanner.test.ts`. The latter executes the native Gold evaluator through durable canonical signal projection and proves execution-only approval does not create VIP/free publication.
- `npm run typecheck` and `npm run typecheck:account-authorization` passed. The `phase-h-authority` edge entry point bundled successfully with external platform imports.

No market data was downloaded and no historical performance study was rerun for this wiring work. No account, channel, schedule or deployed service was activated.

## Resumed integration completion

The final combined workflow and [source checkpoint](README.md) preserve the existing 21-ID VIP release; execution availability does not broaden it implicitly. The scanner now uses consistent asset-scoped venues for primary/higher/anchor reads, and existing lifecycle references keep their recorded source after an approval change. The new regression exercises different Spot/perpetual outcomes on one symbol, revocation while active and missing original-feed evidence.

The Cell47 customer/live migration `20261212131000_cell47_customer_execution_scope.sql` has its own native authority tests. `cell47MigrationChain.test.ts` also passed against its four actual historical function definitions after the complete 130000 account-authority fixture. Purchased Hyro Instant now has contract/evidence/cycle integration and a customer report, with actual signed-history, funding, provider decision and exact withdrawal/reset tests. The separate sandbox simulation is unchanged. Versioned mode-aware live permission limits and native demo-to-live evidence are implemented and tested without altering an existing grant or account risk preference. The customer account page now mounts the live permission component, including its native proof selector and existing private Bybit path.

Phase 4 still requires applying reviewed migrations/functions to an active backend, matching native runner versions, real provider proof and account-specific activation. Source availability does not establish the owner's target returns, pass rates or reward eligibility.
