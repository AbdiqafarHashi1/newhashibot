# Phase 3 release handoff — December 12, 2026

The observed production frontend still serves Phase 2. Supabase project `uqiwbzfcntlcyyewawfc` is **INACTIVE**. The ready PR296 preview is verified at pushed integration commit `21ab2ce07b2d04d23b6d8f72e302b55d8474a56c`. Exact observations and URLs are in [release-state.json](release-state.json). No production deployment, billing change, migration, schedule activation or account START occurred during this audit.

The attempted Supabase restore was rejected with **PaymentRequiredException**: “This organization has unpaid invoices. Settle outstanding payments before trying to restore project.” This confirms the current restoration blocker; it does not establish why the project was originally paused. No restoration or billing change succeeded.

## Release order and gates

1. **Verify and merge the exact candidate.** Require the applicable `.github/workflows/original-saas-readiness.yml`, `phase3-forex-gold-acceptance.yml` engineering/runtime jobs and `native-migration-rehearsal.yml` PostgreSQL 15/17 runs. The latter requires both unchanged and compatibility chains. Do not substitute old committed rehearsal reports or research profitability claims for current engineering evidence.
2. **Observe the matching web release.** `netlify.toml` uses Node 24, `npm run build:web`, and `dist`. Existing production/preview records show Git-associated builds; current production-branch/autopublish settings were not returned by the connector. Verify the production deploy's commit equals the merge commit. Web publication does not deploy Supabase or update an installed Windows runner.
3. **Restore and reconcile the existing backend.** Restoration is currently blocked by the provider-reported unpaid invoices. Once that blocker is resolved, confirm the restored project becomes healthy, preserve a backup, and keep new entries and affected schedules stopped. No exact-head database inventory or reviewed plan is available. Follow `docs/operations/SUPABASE_RELEASE_COMMANDS.md`: inspect real history, source/statement fingerprints, schema/ACLs, function artifacts and schedules; rehearse the actual applied prefix; resolve drift.
4. **Apply the reviewed backend release.** Generate a blocker-free `REVIEWABLE_DRY_RUN` plan for the exact source fingerprint. Dispatch `.github/workflows/deploy-supabase-functions.yml` with `approval=DEPLOY_VERIFIED_RELEASE` and committed `plan_path`; existing `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` secrets are required. `scripts/phase-p/deploy-reviewed-release.mjs` checks the target, source and dry-run pending list, applies SQL, then deploys functions with per-function JWT settings. It does not run automatically on merge. Never replay already-applied migrations or repair migration history blindly.
5. **Install execution schedules paused.** In Launch Setup → Worker schedules, choose **Install signal + execution services paused** (`install_execution_schedules`, scope `ALL`). The signal-only button and the deploy runner's optional `--install-schedules` use `RELEASE1`, which omits execution authorization. Phase 3's private producer runs in `account-signal-authorization` and requires `hashibot_account_authorization_1m`; retain the applicable account command worker and monitoring services. Verify secrets and actual run receipts before activating individual schedules.
6. **Update and verify the Windows runtime.** Install the exact released MT5 package/source on the existing Windows host, preserve host configuration, and restart the supervised `main.py` process. There is no source auto-updater. Verify terminal/account/environment binding, fresh ledger/quotes/contracts and protection. Keep the dedicated investor feed separate from execution terminals. Compile `mt5-agent/mql5/HashiCalendar.mq5` in **MetaEditor**, attach it to the relevant execution terminal, configure `MT5_NEWS_CONTEXT_PATH`, and verify fresh calendar output. Linux tests do not certify that MQL build or a connected Windows terminal.
7. **Verify account readiness and use explicit controls.** Select the account mode/program and reviewed prop rules or bounded owner trial, verify current evidence and permissions, then use the existing account START control. Live execution also requires its normal live grant and local `MT5_ALLOW_LIVE_EXECUTION=true`; Gold Turbo additionally uses `HASHIBOT_GOLD_TURBO_ENABLED`. Deployment itself grants no trading authority. Owner trials remain performance-unqualified and private.

## Phase 3 migration order

All paths are under `supabase/migrations/`; the reconciled database history determines the actual pending set.

```text
20261212120000_phase3_prop_account_modes.sql
20261212121000_phase3_prop_profit_cycles.sql
20261212122000_phase3_mt5_evidence.sql
20261212122500_phase3_prop_withdrawal_reconciliation.sql
20261212123000_owner_forex_phase3_trial.sql
```

Runtime references: `src/components/operations/ReleaseSchedules.tsx`, `supabase/functions/_shared/release-schedules.ts`, `supabase/functions/account-signal-authorization/index.ts`, `src/lib/mt5AgentPackage.ts`, `mt5-agent/README.md`, and `docs/operations/FOREX_OWNER_FEED_SETUP.md`.
