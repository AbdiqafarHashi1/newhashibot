# Execution capacity, exchange prop identity and storage

Date: 13 December 2026, Africa/Nairobi. Branch: `codex/execution-capacity-storage-20261213`. [Release PR #306 and exact-head checks](https://github.com/AbdiqafarHashi1/newhashibot/pull/306). Follow-up to merged [PR #305](https://github.com/AbdiqafarHashi1/newhashibot/pull/305).

## Scope and release boundary

The owner requested a concrete audit and repair of simultaneous position limits across all Personal and Prop modes, correct exchange-versus-MT5 program selection, and lower recurring Supabase use. This is an engineering follow-up. The original AI opportunity source, mode objectives, owner-selected harvest policy and historical trading research remain unchanged. Supabase deployment, credentials and actual provider/Telegram operation remain in the separately authorized setup phase.

## 1. Correct provider identity

Crypto is an asset class, not a platform. An exchange perpetual on Bybit and a crypto CFD on an MT5 broker are distinct contracts, adapters and account programs. A firm name cannot choose the transport by itself.

| Account selection | HashiBot adapter | Handling |
|---|---|---|
| Personal Crypto | Binance or Bybit | Existing linear crypto adapters and account-specific native evidence. |
| HYRO Bybit two-step / supported Instant | Bybit API | Existing purchased program and cycle controls. |
| CFT Bybit two-step | Bybit API | New explicit `CFT_BYBIT_2STEP`, AI-only program identity. |
| Historical CFT or Bright crypto CFD profiles | MT5 Prop bridge | Preserve distinct `CFT_2STEP` / `BRIGHT_2STEP` identities and recorded positions. These are not Bybit programs. |
| Personal Forex / Gold | MT5 Personal bridge | Actual broker contracts, balance, margin and native management. |
| Forex / Gold Prop | MT5 Prop bridge | Purchased supported evaluation, funded or Instant terms. |

The new CFT Bybit setup is account/customer/provider/environment/version scoped, requires an administrator and a paused flat account, and does not migrate an old CFD account automatically. Its separate program identity does not borrow a historical strategy backtest or invent purchased risk and profit terms.

CFT Bybit's verified program terms explicitly include both daily-loss reset minutes and qualifying-trading-day reset minutes in UTC, plus whether the daily loss allowance uses original initial balance or reset balance. These are independent controls. The native history projection reconstructs the actual reset balance from the reconciled wallet by subtracting **all** subsequent cash movements, including deposits, withdrawals, fees, funding and adjustments. It derives entry/profitable days from the purchased trading-day boundary; deposits cannot count as profitable trading days. It holds new entry if the preserved baseline does not cover the required reset. This calculation reads the existing archive without adding a new recurring snapshot.

Primary platform references: [Hyro platforms](https://www.hyrotrader.com/trading-platforms/), [CFT product FAQ](https://cryptofundtrader.com/last-updates-faq/), [BrightFunded CFD platforms](https://brightfunded.com/cfds/platforms). Actual purchased terms and permitted automation must be verified for the specific account during setup. A platform being offered by a firm does not imply that HashiBot implements that adapter.

## 2. Simultaneous positions and selection presets

The effective limit is the lowest applicable base brain, selected preset, saved account limit, approved Personal capital tier and native provider capacity. It is a ceiling, not a requirement to fill every slot. Outstanding entries reserve capacity before any provider order is submitted.

| Execution mode | Base brain maximum | Saved-preset maximum and default |
|---|---:|---|
| Binance / Bybit Personal | 5 | Conservative 2; Balanced 4; Growth 6, bounded by the base and capital tier below. |
| MT5 Personal | 4 | Conservative 2; Balanced 4; Growth 6, bounded by the base and capital tier below. |
| Crypto Prop evaluation, P1 / P2 | 3 | Prop Safe: default 2, configurable up to 3. |
| Crypto Prop funded | 3 | Prop Safe: default 2, configurable up to 3. |
| Crypto Prop Instant | 2 | Prop Safe: maximum 2. |
| MT5 Prop evaluation, P1 / P2 | 3 | Prop Safe: default 2, configurable up to 3. |
| MT5 Prop funded | 3 | Prop Safe: default 2, configurable up to 3. |
| MT5 Prop Instant | 2 | Prop Safe: maximum 2. |

| Eligible Personal capital, USD equivalent | Capital-tier maximum | Conservative effective ceiling | Balanced / Growth effective ceiling |
|---|---:|---:|---:|
| Up to $100 | 1 | 1 | 1 |
| Above $100 through $250 | 1 | 1 | 1 |
| Above $250 through $500 | 2 | 2 | 2 |
| Above $500 through $1,000 | 3 | 2 | 3 |
| Above $1,000 | 4 | 2 | 4 |

The Personal table assumes owner and provider limits do not lower these ceilings. Capital is the approved, reconciled trading amount, not an unverified balance, a deposit interpreted as profit or a floating gain. Existing saved owner limits are preserved. The AI path uses its explicit capital policy rather than stacking the legacy House Money growth multiplier or the old strategy-specific Personal selectors.

**Count physical native positions correctly.** An exchange one-way position with TP1 and TP2 reduce-only exit orders consumes one position slot. The MT5 hedging bridge's TP1-and-runner plan opens two child tickets and must reserve two slots before either can be submitted. A full-target MT5 plan consumes one. A one-slot account cannot accept a two-ticket plan; it may use an independently valid full-target plan already permitted by the AI contract. The adapter never changes the plan merely to evade a cap.

The per-symbol guard prevents a second setup on an occupied symbol. A split setup's own two children are admitted together. Pending/reserved symbols also participate in concentration and shared-currency/crypto-market risk checks. All current native positions count, including positions opened outside HashiBot; uncertain submission holds new admission pending reconciliation.

### Repairs

- Count `RESERVED`, `SUBMITTED` and unresolved/old `OBSERVED` reservations in account, symbol and shared-factor exposure. Exclude an observed reservation only when the current exact native evidence already accounts for it.
- Bind reservation symbol, native symbol, management kind and physical slot count to the immutable execution artifact. Do not trust a client-supplied slot count.
- Recalculate capacity under the same account row lock as SQL authorization, so two concurrent planners cannot both take the last slot.
- Require whole-plan child capacity; validate positive integer account limits rather than accepting fractions.
- Preserve actual native position counts and canonical broker mappings in the capital/planner context.
- Revalidate capacity on the actual native entry-send path. Position protection, partial exits, maximum-hold closure and other existing management do not stop because entry capacity is full.

The final submission review also binds a customer MT5 command to its paired native terminal account, rechecks expiry immediately before each child order, and requires an existing exchange stop to cover the full native position on the correct exit side. If expiry occurs after the first MT5 child fills, that child remains protected and goes through the existing partial-entry reconciliation; the second child is not sent.

## 3. Reduce repeated storage work

| Change | What is reduced | What is retained |
|---|---|---|
| Healthy background native-ledger refresh every five minutes | Repeated history fetches, empty interval rows and archive-head updates on every minute. | Entry-time fresh accounting, immediate incomplete-history recovery, current provider proof and open-position management. |
| Compact successful Bybit monitor heartbeat | Repeated raw wallet, position and order payload after the matching current proof was saved. | Account-scoped proof reference/time, counters, warnings and actual management receipts. |
| New AI requests retain structured input once | Duplicate canonical text copy of the same market input. | Structured evidence, canonical hash, source key and generation/usage authority. Existing historical records are not rewritten. |
| Unchanged AI WATCH state avoids a persistence write | Writes whose only changes are evaluation time/version. | Fresh market evaluation, publication retry, new closed-bar progress, changed hold reason, confirmation, expiry and invalidation. ACTIVE freshness/projection behavior is preserved. |
| Created-time index for AI runs | Unnecessary work for actual time-ordered queries. | Existing row-level access and audit identities. |

The current provider proof was already one upserted row per account, not an appended full snapshot every time. The compact heartbeat references that mutable current proof explicitly; it does not pretend that a later read recovers an old raw snapshot.

**Bounded estimate:** a continuously healthy account's background ledger intervals decrease from 1,440 to 288 per day at a five-minute interval, an 80% reduction in that class of rows. For three such accounts over 30 days, this is 129,600 versus 25,920 interval rows. Entry-time refresh, recovery and actual financial events are additional. This is not an 80% claim for total Supabase writes, storage, CPU or billing.

One six-symbol/32-bar sample canonical request occupied 18,825 UTF-8 bytes. Omitting its duplicate text at 48 requests per day would avoid about 27.1 MB of logical text over 30 days, before PostgreSQL compression, indexes and WAL. This is an illustrative sample, not a measured production saving or a promise that the project fits Free.

Trade/deal identifiers, amounts, payments, subscriptions, objective-cycle state and uncertain order reservations retain their financial/security purpose. The release does not delete historical financial evidence or store candles/images continuously merely for presentation. Existing 14-day heartbeat retention has a cleanup job that must be verified and explicitly enabled at setup; its previous migration installed it inactive.

## 4. Verification and connected setup

Local verification:

| Check | Result |
|---|---|
| Combined AI policy, provider and actual SQL suite | 264 passed. |
| Final native crypto submission regressions | 8 passed, including changed/undersized stop protection and incomplete inventory. |
| Complete native MT5 Python suite | 305 passed, including delayed child submission and protected partial-entry handling. |
| Strict AI and account-authorization TypeScript | Passed. |
| Frontend TypeScript and production build | Passed. |
| Edge Function dependency bundles | 40 passed. |
| Changed frontend ESLint and diff whitespace checks | Passed; repository ESLint does not claim coverage for its ignored Deno/test files. |

Required hosted gates cover the final PR head: AI policy/provider/SQL, native MT5, the existing SaaS checks, desktop/phone browser scenarios and both native PostgreSQL 15/17 migration chains. Consult the PR's exact-head checks for their completion rather than treating local fixtures as hosted or connected evidence.

The daily-reset suite exercises actual local PostgreSQL-compatible functions, including Nairobi session timezone, rather than replacing the RPC with a canned response. The capacity SQL suite exercises concurrent stale admissions, immutable child counts, whole-account limits, pending shared-currency exposure and stricter saved limits before submission. Engineering fixtures prove mechanics; actual broker receipts and project usage are measured after deployment.

Apply these missing additive migrations in sequence with their matching functions and bridge:

1. `20261213150000_execution_capacity_guards.sql`
2. `20261213151000_execution_storage_savings.sql`
3. `20261213152000_cft_bybit_programme.sql`
4. `20261213152500_ai_exchange_prop_day_evidence.sql`

Then read back each existing account's actual selected provider/program, position/preset/capital limits, current reservations and managed positions. Reconcile old configuration; do not infer its current values from source defaults. For a CFT Bybit account, record purchased terms, daily and trading-day clocks, correct account phase and covered native baseline. Verify ordinary start/stop/management and an actual native close on the first controlled demo account. Inspect database table sizes and scheduled retention before choosing the ongoing service tier.

Continue using [Phase 5 connected setup](PHASE5-CONNECTED-SETUP.md). No live database, account, channel or paid API request is required to merge this source release.
