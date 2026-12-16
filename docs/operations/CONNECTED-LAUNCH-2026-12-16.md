# Connected HashiBot launch — 16 December 2026

## Scope and observed production state

The owner authorized completion of the original HashiBot setup: restore and reconcile Supabase, deploy the matching application, connect hourly GPT analysis and real feeds, Telegram channels and onboarding, M-Pesa and an optional card provider, then verify the first administrator demo accounts. Owner-only configuration is to be completed one step at a time.

The intended project is `uqiwbzfcntlcyyewawfc`, under the **HASHI PROJECTS** organization. The connected management API confirmed the **Pro** plan. Restoration was requested successfully, and the project reached **ACTIVE_HEALTHY**. The database reports PostgreSQL **17.6**; the project release is **17.6.1.127**.

Read-only inspection found:

- **140 recorded migrations**, forming the exact version prefix through `20260730140000_100_fix_unified_market_scanner_config`.
- **19 previously deployed functions**, including two restored-only names: `admin-schedular-action` and `runtime-truth`.
- **Nine existing HashiBot cron jobs**, all inactive when inspected.
- Previously enabled scanner/new-entry flags and two previously enabled crypto demo/testnet account records. Those entry flags were paused for reconciliation. Existing monitoring flags were preserved.
- An existing MT5 demo account record whose last recorded heartbeat was in July. Saved account records do not establish current native connectivity.
- Unrelated restaurant objects in the same public schema. They are outside this release's repair scope and must be preserved.

The schema, grants, policies, triggers, migration ledger, cron metadata, selected legacy definitions, and all 19 deployed function sources were captured in the ignored private directory `work/connected-launch-20261216`. The catalog capture used one repeatable-read read-only transaction. Secret values were not printed or included in these receipts.

## Connected actions completed

1. Restored the original project and confirmed its plan and health.
2. Paused scanner dispatch, Telegram operational dispatch, provider entry flags, and account entry flags. No position-close instruction was sent.
3. Deployed only the read-only `saas-launch-status` diagnostic endpoint with JWT verification enabled. It accepts a verified administrator or the exact server service credential, tolerates unavailable schema sections, and reports credential presence separately from verified service operation. A real request using the project's valid public anonymous key reached the hosted handler and was denied with HTTP 401, confirming the deployed runtime does not grant anonymous inspection.
4. Attempted a same-project diagnostic call using the already-stored Vault service credential without retrieving its value. The gateway rejected it with **401 `UNAUTHORIZED_INVALID_JWT_FORMAT`**. That stored credential cannot be treated as a usable deployment or scheduler credential.
5. Configured and read back the website's production `VITE_HASHIBOT_SUPABASE_URL` and public anonymous key on Netlify project `hashibot` (`ef1da5dc-518b-4a12-a517-b5e788e55ecc`). Both match the restored project. These are public browser configuration, never a service credential. The supported default scopes were used after a Builds-only request returned HTTP 403. A new build is required to include them.

No payment was collected, customer message was sent, provider order was opened, or cron was activated by these actions. No database migration has yet been applied during this connected checkpoint.

## Forward repairs in this release

| Migration | Purpose |
| --- | --- |
| `20261216013358_release_scheduler_cron_api.sql` | Uses `cron.alter_job` instead of unsupported direct catalog writes; installation remains paused. |
| `20261216013759_daraja_fixed_term_execution_access.sql` | Repairs seven/thirty-day VIP and thirty-day execution purchase handling, immutable price terms, account binding, renewals and slot reuse. |
| `20261216013907_paypal_standard_checkout.sql` | Adds disabled-by-default PayPal Standard hosted one-off checkout, capture reconciliation, owner setup, private bindings, and canonical payment/access handling. |
| `20261216014419_restored_trade_truth_rpc_compatibility.sql` | Repairs observed missing trade-truth fields, ambiguous RPCs, account-position uniqueness and required row fields while preserving historical orders. |
| `20261216014810_legacy_operator_authorization.sql` | Retires unscoped cleanup and protects the restored runtime reports and their dependent views. |

The migration chain now contains **280 automatic files**, so **140 are absent** from the restored version ledger. These are an observed pending set, not evidence that the upgrade has run.

All **44 source function entrypoints** are accounted for, including the two restored compatibility names and two new PayPal endpoints. The legacy scheduler spelling imports the canonical administrator-authenticated handler. It does not preserve symbol-wide cleanup authority.

See [PAYPAL-STANDARD-SETUP.md](PAYPAL-STANDARD-SETUP.md) for the exact merchant fields, webhook events, fixed-term purchase behavior, recovery, and real-provider checks. PayPal guest/card availability remains provider-dependent; this integration does not create recurring subscriptions or claim completed merchant verification.

## Verification and limits

The initial combined focused run passed **66 tests** covering actual payment/access SQL, provider response fixtures, account isolation, scheduler installation, connector containment, legacy operator authorization, read-only diagnostic authentication, and existing admin journeys. Independent review then found and repaired review-only PayPal adverse-event ordering and an active legacy Binance cleanup caller. The final combined run passed **81 tests, zero failures**, including those new regressions and the restored quarantine predecessor permission block. The captured receipt is `work/connected-launch-20261216/final-targeted-tests.log`.

The PayPal correction atomically records a capture-bound hold for an already-resolved dispute or partial refund before first fulfillment. A later successful payment lookup cannot bypass that review. Selected-account overview sync also no longer treats an empty position list as proof that an order closed; incomplete snapshots cannot close rows or certify success. Native account monitoring retains terminal reconciliation authority.

Frontend TypeScript and the web build passed. All **44 Edge import bundles** passed local bundling. The source activation checker passed. Bundling does not execute Deno's external imports or prove hosted operation.

The parent release's PostgreSQL 15/17 native rehearsal and SaaS/AI checks passed on PR 309. That is evidence for the parent source only. The current candidate must run its own native and application checks.

Focused database tests use PGlite, which reports PostgreSQL 18.6 in this workspace. They prove the tested application SQL behavior with explicit platform fixtures; they do not certify live pg_cron, pg_net, Vault, or provider behavior. The native CI's extension pins also differ from the restored project's versions, so a clean-chain pass cannot be relabeled an exact restored-platform upgrade.

## Remaining reconciliation gates

1. **Verify a recoverable backup.** The Supabase connector cannot inspect/download managed backups, and the browser reached the Supabase sign-in page. No managed backup has been verified in this checkpoint. The captured metadata and function source are not a full data backup.
2. **Preserve unknown history honestly.** The first eleven ledger rows have null names/statements. Do not manufacture statement provenance, relabel them, or replay those files. The five unusual historical filename aliases already have matching source versions.
3. **Verify actual upgrade prerequisites.** Review the captured restored catalog against every pending dependency. Repair proven discrepancies through the additive source files; a fresh clean database is not the restored database.
4. **Use transaction-contained migration application.** The local connector helper binds source hashes and the exact observed ledger, removes only audited outer transaction pairs, and pauses any created HashiBot jobs before commit. It prepares changes to only the freshly generated connector ledger row after verifying stored statement tokens. Its behavior against the live connector remains unverified; stop on any transformed or ambiguous receipt.
5. **Deploy matching functions and verify their artifacts.** Preserve or explicitly supersede the two legacy entrypoints. A fresh listing after restoration contains 20 functions, including the new diagnostic. All 19 originals now report one higher version than the initial restoration inventory and match their downloaded version; their bundle hashes remain unchanged. Preserve this observed metadata change rather than claiming unchanged versions. The diagnostic's own captured source also needs reconciliation to the final release.
6. **Recover secure settings, then exercise the real customer journey.** Confirm OpenAI allowance/expiry, real feed freshness, bot permissions and channel bindings, provider demo synchronization, payment configuration, and test identity. Keep purchases/entries gated by their actual readiness checks. Observe receipt → entitlement → onboarding → Telegram admission and one demo account's order/protection/closure before reporting end-to-end completion.

## Next owner step

Complete the Supabase dashboard sign-in in the preserved browser page so the backup and secure deployment settings can be verified. Continue with the existing project; do not create a new one. Subsequent OpenAI, Telegram, merchant, demo-terminal and controlled customer-payment steps should be requested individually after their concrete remaining requirements are known.
