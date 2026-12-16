# Runtime data retention — restored project, 16 December 2026

## Measured state

Read-only inspection of project `uqiwbzfcntlcyyewawfc` at 05:33 Africa/Nairobi measured **1,744,768,147 bytes (about 1.63 GiB)** in the PostgreSQL database. This is database allocation, not the project's complete disk/WAL footprint. Post-restore statistics were mostly zero and had no useful reset timestamp; no index was classified as unused from those counters.

| Relation | Allocated bytes including indexes | Exact rows observed | Latest data timestamp |
| --- | ---: | ---: | --- |
| public.strategy_candidates | 759,545,856 | 69,928 | 30 July |
| cron.job_run_details | 439,115,776 | 131,750 | 13 July |
| public.candles | 190,685,184 | 441,259 | 8 July |
| public.execution_monitor_heartbeats | 121,643,008 | 47,655 | 30 July |
| public.hashibot_retention_archive | 56,360,960 | 105,000 | 9 July |
| public.cron_heartbeats | 50,364,416 | 163,727 | 13 July |
| public.telegram_alert_digest | 36,126,720 | 54,844 | 13 July |
| public.indicator_snapshots | 20,291,584 | 55,758 | 8 July |
| public.telegram_deliveries | 16,605,184 | 24,217 | 30 July |
| public.mt5_account_snapshots | 9,019,392 | 8,976 | 30 July |

Evidence is in the ignored `work/connected-launch-20261216/lean-resource-*.json` files. Only metadata, aggregate counts and safe classifications were retrieved; credential values, provider payloads and customer identities were not exported.

## Reviewed one-time cleanup

The root worker owns remote writes. The diagnostic/candidate batch review plan is the ignored file `work/connected-launch-20261216/lean-cleanup-reviewed.sql`. Its cache-truncation section A is now superseded by the tracked forward migration `20261216030321_observed_stale_cache_purge.sql`, so that the schema-classified operation receives a source-bound migration receipt. This report does **not** claim either cleanup path has run.

1. **Entirely stale intraday cache:** 441,259 candle rows, all in 5m/15m/1h/4h; newest `2026-07-08T17:30:00Z`.
2. **Disposable archive copies:** 105,000 rows, every source is `candles`; newest `2026-07-09T06:37:38.633983Z`. Copying expired candles into this table had merely moved storage.
3. **Rejected, unreferenced candidates:** 68,040 rows, newest `2026-07-15T00:50:26.965570Z`. Preserve the 170 converted, 17 approved, 2 pending and 1,699 research candidates, including the two referenced by signals.
4. **Known retired HashiBot cron receipts:** 131,750 completed/failed rows, runid range 55378–187127, job IDs 36–40 and 45–52. The restored `hashibot_cron_consolidation_backup` proves all 13 job names belong to HashiBot. None remain in the current `cron.job`, so the earlier current-job join missed the complete backlog.
5. **Expired diagnostics:** old digest and heartbeat rows. Retain the newest heartbeat per job or customer/account/provider scope so the operator can still see stale/disconnected evidence.

Catalog inspection found no incoming foreign keys or noninternal triggers on candles, archive, cron receipts or the diagnostic targets. Public targets are owned by `postgres`; the cron table is owned by `supabase_admin`. The candidate table **does** have an incoming `signals.candidate_id` foreign key and must never be truncated.

For the two entirely stale cache tables, the tracked migration locks them, rechecks exact counts, oldest/newest timestamps, frame distribution, relation types, owners, incoming foreign keys, noninternal triggers and inheritance. It then uses `TRUNCATE ONLY ... RESTRICT`, never `CASCADE`. Both cache tables empty is a no-op on a fresh database. Any nonempty changed or partially empty cohort aborts; this is not a generic purge. All other sets use bounded primary-key pages with a frozen one-time scope. Each response returns both scanned and deleted counts plus the last scanned key. A zero-delete page is not the end of the scan.

The final cron pagination query's live `EXPLAIN` used `job_run_details_pkey`; materializing the input page before the ownership predicate avoided the full scan selected by the earlier join-first shape. Candidate and digest primary-key plans were also verified. One attempted aggregate latest-heartbeat proof query timed out; it was not repeated. A subsequent exact-marker activity lookup found no active backend to cancel.

## Ongoing retention change

Forward migration: `20261216024006_bounded_runtime_data_retention.sql`.

It replaces the old generic, mutable table-policy cleanup with eight fixed targets and predicates:

| Target | Retention and protection |
| --- | --- |
| HashiBot cron receipts | Completed/failed only, older than seven days; current or archived job identity **and exact command** must match |
| Cron heartbeats | HashiBot jobs only, older than seven days; newest per job preserved |
| Execution monitor heartbeats | Binance/Bybit diagnostics older than seven days; newest per provider, environment, customer, account and execution scope preserved |
| Legacy alert digest | Known HashiBot diagnostic producers only, older than seven days |
| Candles | 1m/5m/15m: seven days; 30m: 14 days; 1h: 30 days; 4h: 90 days; 1d: 400 days; unknown frames preserved |
| Indicator snapshots | Derived state older than seven days |
| Candidates | Rejected, older than 30 days and unreferenced by signals; all other statuses preserved |
| Archive | Candle/indicator copies older than 30 days; all other archive sources preserved |

Candle horizons preserve multi-timeframe warmup. These are deletion eligibility windows, not a promise that asynchronous maintenance removes each row at the exact expiry second.

The runtime sweep examines at most 1,000 rows per target, at most 8,000 total. Durable cursors advance even when a page contains only protected rows. Empty/completed passes wrap the cursor for later arrivals. No full-backlog counts, payload exports, archive duplication or large new indexes are required. Lock and statement timeouts bound contention; an advisory lock prevents overlapping sweeps. After a successful sweep, the maintenance wrapper preserves the existing 24-hour owner-review export-copy cleanup, capped at another 1,000 expired copied rows and 100 empty expired export headers. It does not call the older broad archive-cleanup wrapper. The existing maintenance schedule stays **OFF**, and this retention migration itself deletes no data.

The legacy two- and three-argument cleanup overloads had conflicting defaults. The test reproduces that ambiguity using the actual predecessor SQL. The migration recreates the three-argument overload without defaults using `DROP ... RESTRICT`, preserving explicit three-argument callers and the two-argument administrator interface. The live catalog showed no incoming dependency on the replaced overload. Unexpected future dependencies cause migration failure instead of cascading removal.

Administrator dry-run and cleanup endpoints check the current administrator role. Owner/cron maintenance remains unavailable to public, anonymous, ordinary authenticated and service-role RPC callers. Changing the old policy table cannot expand the fixed cleanup scope.

## Records explicitly preserved

- Authentication users, sessions, profiles, keys, credentials, provider settings and access.
- Payments, checkout bindings, receipts, subscriptions, disputes, refunds, entitlements and onboarding.
- Signals, lifecycle updates, delivery receipts, source outcomes and canonical report evidence.
- Trades, fills, protection/close evidence, account snapshots and all queue state.
- The 973-row legacy execution-order backup. Current `execution_orders` is empty, so that backup must not be mistaken for redundant data.
- Research candidates, replay/research datasets and scanner/source lineage.
- Unrelated restaurant tables, storage and their data.
- Unknown archive sources and unknown timeframes.

Two restored signals are still labelled active with July expiry dates. Retention does not invent a terminal outcome or alter their state.

## Index and storage implications

The present cleanup uses existing primary keys and ordered scope/time indexes. No speculative index removal was based on reset statistics.

The follow-up migration `20261216025657_restored_reporting_rls_and_duplicate_indexes.sql` removes eight independently verified exact duplicate copies. The largest is `mt5_snapshots_account_captured_idx`, an identical copy of `mt5_snapshots_account_time_idx` on `(account_id,captured_at DESC)`. The eight copies occupied 835,584 bytes in the captured catalog, about 0.80 MiB. This is a modest storage/write improvement, not the main cleanup saving.

| Removed copy | Retained index |
| --- | --- |
| `idx_customer_subscriptions_access_status` | `idx_customer_subscriptions_access` |
| `idx_customer_subscriptions_payment_status` | `idx_customer_subscriptions_payment` |
| `execution_event_logs_execution_id_idx` | `execution_event_logs_execution_created_idx` |
| `mt5_snapshots_account_captured_idx` | `mt5_snapshots_account_time_idx` |
| `mt5_accounts_owner_identity_uidx` | `mt5_accounts_user_id_broker_server_account_number_hash_key` |
| `runtime_event_idempotency_key_unique` | `runtime_event_idempotency_pkey` |
| `runtime_incidents_fingerprint_unique` | `runtime_incidents_pkey` |
| `runtime_worker_leases_lease_name_unique` | `runtime_worker_leases_pkey` |

The migration rechecks table identity, access method, uniqueness, key/include columns, operators, collation, ordering/null behavior, predicates, expressions and validity before removal. It preserves constraint-backed, clustered and replication-identity indexes, and preserves a copy if its keeper is absent or different. `DROP INDEX ... RESTRICT` prevents cascading changes. Source searches found no application query or named-constraint dependency on the removed copies; prior automatic migrations do not already remove them.

The candle `(symbol,timeframe,open_time DESC)` index overlaps the unique ascending index for equality-scoped lookups, but is not an exact structural duplicate. It remains unchanged.

Ordinary `DELETE` makes space reusable after vacuuming; deleted-row counts do not prove a smaller physical file. Guarded `TRUNCATE` can release the stale cache allocation directly. Any subsequent vacuum, table rewrite or index maintenance is a separate owner-controlled operation, especially for the platform-owned cron table.

## Verification

```sh
node --test --test-concurrency=1 tests/operations/boundedRuntimeRetention.database.test.mjs
```

**Six tests passed, zero failed.** They execute the actual new SQL, original legacy overload bodies and the existing owner-export cleanup helper through PGlite and cover:

- No cleanup or activation during migration.
- Retired-job identity, false-prefix/foreign-job protection, and zero-delete page advancement.
- Multi-timeframe retention; signal-linked, approved and research candidate preservation.
- Latest observations for two separate customers/accounts.
- Complete preservation of payment/access/trade/signal/queue/restaurant fixtures.
- Administrator authorization, read-only preview, role revocation, and denied direct/private/service calls.
- Hard batch caps, unsupported-target rejection and absent restored-only tables.
- Atomic rollback of earlier deletes and cursor changes when a later target fails.
- Continued bounded removal of expired owner-export copies while unexpired downloads and original ledgers remain.

The test is picked up by the existing `tests/operations/*.database.test.mjs` CI glob. PGlite tests do not replace the native PostgreSQL migration rehearsal or prove the live cleanup has run.

## Follow-up: five restored tables without RLS

The fresh advisor and catalog inspection confirmed RLS was disabled and anonymous/authenticated `ALL` grants existed on all five tables below. No existing policies or dependent views were present, and current pending source contained no repair. Column privilege metadata was inspected without reading stored command or credential values.

| Table | Administrator access through authenticated role | Trusted service access |
| --- | --- | --- |
| `free_channel_publications` | Read only, current administrator check | Read and insert receipts |
| `telegram_campaign_logs` | Read only, current administrator check | Read and insert receipts |
| `hashibot_cron_consolidation_backup` | Read safe job metadata columns only | Read source proof |
| `hashibot_scheduler_jobs` | Read only, current administrator check | Read only |
| `hashibot_scheduler_runs` | Read only, current administrator check | Read, insert and update run status |

The backup's `command` column can hold historical authorization headers, so it is not granted to browser roles, including browser administrators. Current frontend source does not read any of these five tables directly. The Telegram publisher/incentive helpers use service reads/inserts. The restored scheduler dispatcher writes as its database owner. Owner SQL maintenance retains access.

The migration removes table and independent column grants before installing administrator-only read policies. Ordinary customers receive no rows; anonymous callers have no table access. No broad authenticated write policy is added. Any unexpected preexisting policy or relation type stops the migration for review. The three restored-only scheduler tables are skipped on a clean chain where absent.

`tests/operations/restoredReportingRls.database.test.mjs` also passed **five tests, zero failed**, using the actual legacy table DDL and actual forward SQL. It reproduces the prior anonymous access; verifies customer/forged-role denial, administrator role revocation, command-column protection, service receipt writes, unchanged rows/runtime flags, and untouched restaurant access; proves uniqueness after all eight duplicate removals; and exercises mismatched/sole/constraint-backed/replication-identity index preservation and absent restored-only tables.

## Tracked one-time cache purge verification

Migration `20261216030321_observed_stale_cache_purge.sql` follows the retention and RLS/index migrations. It changes no operational flag. In addition to the exact 441,259/105,000 row counts and timestamps above, it checks candle frame counts: 271,360 for 5m, 123,516 for 15m, 45,984 for 1h and 399 for 4h. Archive rows must all be candle copies and older than 30 days.

`tests/operations/observedStaleCachePurge.database.test.mjs` passed **three tests, zero failed**. It verifies the fresh-empty no-op; wrong and partially empty nonempty cohorts; incoming foreign-key, truncate-trigger and owner-change aborts; and preservation of financial rows, restaurant rows and runtime flags. The tests use small actual SQL fixtures, not a generated 500,000-row approximation of the observed production data. The positive observed-cohort purge must be established by the root worker's live source-bound migration and before/after receipt.

All three new test files are included automatically by the existing operations database-test glob: **14 targeted SQL tests passed in total**. This source handoff does not claim any of the three forward migrations has been deployed.

Sources: [Supabase database and disk size documentation](https://supabase.com/docs/guides/platform/database-size), [column-level privileges](https://supabase.com/docs/guides/database/postgres/column-level-security), and [duplicate-index advisor guidance](https://supabase.com/docs/guides/database/database-linter?lint=0009_duplicate_index). The repository's pinned Supabase CLI v2 was retained after checking the current changelog; no CLI upgrade was mixed into this work.
