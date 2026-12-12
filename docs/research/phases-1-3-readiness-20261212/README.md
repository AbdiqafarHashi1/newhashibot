# Phases 1–3 customer readiness continuation

Date: 12 December 2026, Africa/Nairobi. Base: merged Phase 3 PR #296 (`9a1b93de118c4dcc08ef99ef2cf6ad7dd86cfe92`). Continuation branch: `release/phases-1-3-customer-readiness`. The completed research is already preserved in `e5a07b4c4ea6dfa9a0e19374c7d5519ea5d97aa4`.

## Engineering outcome

The owner's approved strategies now have an ordinary customer execution route, with source approval kept separately from internally measured performance. The route covers selection, closed-data discovery, conditional confirmation, durable canonical signals, account authorization, position sizing and native provider dispatch. Existing Signal Mode publication and its 21 approved IDs are preserved. This continuation does not issue new measured-performance releases.

| Area | Completed source behavior |
|---|---|
| Customer selection | Source-pinned, immutable approval rows support the retained Binance, Bybit and MT5 configurations in their declared products, modes and environments. Saving a selection remains separate from starting an account. |
| Scanner coverage | Approved symbol/timeframe streams include expanded Crypto and H4/D1 where declared. Primary, higher-timeframe and anchor prices use a consistent venue. Existing references retain their original venue when an approval is disabled. |
| Account authority | Current subscription, account identity, selected strategies, configuration fingerprint, provider state, policy limits, stops and live grants are still checked at authorization and dispatch. Revocation blocks new entries while existing lifecycle management remains available. |
| Live permissions | New explicit grants can use the selected mode's supported limits. Existing grants retain their prior cap and expiry. Customer account pages now mount the live permission/revocation screen and display selectable native demo evidence. Granting permission does not start trading. |
| Hyro Instant | Admin setup binds the purchased program, actual account identity and account-specific strategy permission. Signed account/history evidence drives risk review, qualifying days, profit-objective lock, separate provider reward confirmation and exact withdrawal/cycle reconciliation. The customer sees a read-only current report. |
| Native demo evidence | Protected and fully closed Gold Turbo, native Cell47 MT5 and native Cell47 Bybit round trips can support compatible customer live permission. Evidence is scoped to owner, account, provider, mode, policy, engine and configuration. |

See [the acceptance protocol](PROTOCOL.md) and [the detailed execution authority checkpoint](EXECUTION-ENGINEERING.md) for the retained source configurations and execution contracts.

## Repairs made while resuming the unfinished worker

- Corrected native certification SQL parsing and JSON expression handling. Missing receipt fields, wrong strategy versions, foreign identities, expired leases and incomplete settlement evidence fail closed.
- Preserved native broker strategy identity (`magic`), comments and millisecond timestamps in both MT5 deal exports. Gold certification uses actual protected-position and signed deal evidence; it does not infer a successful trade from a submission response.
- Mounted the previously orphaned customer live permission component. Demo evidence now has explicit loading, failure, refresh and expiration states, and switching accounts clears stale selection state.
- Added the customer Instant report. Its profit objective and a provider-confirmed reward remain separate statuses.
- Reconciled Bybit funding executions with their signed settlement transactions, including the documented opposite fee/funding signs. Funding rows are retained instead of being rejected as unmatched entry/exit orders.
- Kept Spot and perpetual lifecycle observations separate after strategy approval changes. A missing original feed cannot be replaced with another venue's price.
- Added these integration cases to the customer-readiness workflow and supplied the Python import path and numerical dependencies used by the retained accounting invariant tests.
- Preserved the Crypto trial CSV's exact original line endings so its committed bytes match the recorded SHA-256. No outcomes or research parameters were changed.

## Verification

`verification.json` records exact local commands, outcomes and changed-source hashes. Checks use disposable database fixtures, native-provider mocks and deterministic accounting inputs. The new GitHub workflow runs the customer routes, native evidence, Instant cycle, live-permission and scanner regressions, all four relevant TypeScript checks, all 39 Edge Function bundle checks and the frontend build. The existing PR workflows additionally rehearse the migration chain on PostgreSQL 15 and 17 and run the repository's required release checks.

These checks establish source integration. They do not stand in for a deployed backend, an installed Windows terminal, actual market delivery, a real broker order or a provider payout. The PR records the final head and remote check results.

## Completed performance work

Both fixed studies are complete. They are retained without changing the owner's approved availability:

- [Crypto](../crypto-performance-20261212/RESULTS.md): 104 strategy/filter/exit/portfolio configurations, controls and 27,968 account replays. Frozen development nominees did not establish a new configuration meeting the complete mode objectives in the later period.
- [Forex and Gold](../phase3-distinct-20261212/RESULTS.md): 504 configurations across two information families. All three development nominees failed at least one required later-block cost check.

These are reused chronological research periods, not newly untouched holdouts. Preserve the retained VIP, Personal, Cell47 and Gold controls and the owner's reported external-testing authority. Do not repeat these grids merely to refresh a checkpoint or label a losing new candidate as an improvement.

## Exact next-worker instructions: Phase 4

The owner's later December 12 instruction corrects the sequence: **Phase 4 is the God Mode admin UI**, then Supabase billing/restoration and connected setup. The [Phase 4 release checkpoint](../../releases/PHASE4-ADMIN-20261212.md) is the current continuation authority.

1. Preserve merged customer-readiness PR #297 and the saved research; do not restart Phases 1–3.
2. Complete and deploy the existing seven admin workspaces, with real controls and honest unavailable states while Supabase is inactive. Do not rebuild a parallel console.
3. After the owner restores billing, follow the existing reviewed Supabase release procedure against the existing project. Reconcile actual migration history and source fingerprints before preparing a deployment plan.
4. This continuation's migrations, in order, are `20261212130000_customer_owner_approved_releases.sql`, `20261212131000_cell47_customer_execution_scope.sql`, `20261212140000_owner_approved_scanner_routes.sql`, `20261212150000_profile_aware_live_permissions.sql`, `20261212151000_hyro_instant_evidence_cycles.sql`, and `20261212152000_native_demo_live_certification.sql`. The Phase 4 source also adds `20261212160000_signal_editorial_readiness.sql`; reconcile the whole existing history, not just this list.
5. Deploy matching Edge Functions and the native MT5 runner with their reviewed schema. Preserve account selections, permission caps, provider bindings, and paused/start state unless the owner explicitly changes them.
6. Confirm actual provider identity, history, protection and settlement evidence, both VIP delivery channels, acknowledgement-linked outcomes and the purchased Instant program's account contract. Starting accounts and enabling schedules belong to the subsequent connected setup, with account-specific activation and real receipts recorded separately from source and fixture checks.

No Supabase restoration, backend deployment, account START, broker order, withdrawal or channel activation was performed in this continuation.
