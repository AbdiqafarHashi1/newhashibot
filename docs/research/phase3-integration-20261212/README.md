# Phase 3 Forex and Gold — execution integration checkpoint

Date: December 12, 2026. Branch: `release/phase3-forex-gold`. PR: [#296](https://github.com/AbdiqafarHashi1/newhashibot/pull/296).

This checkpoint records implementation and verification. It does not replace the retained strategy results, certify a profitable account, or report a real broker order. Existing owner authorization covers development and private demo/live wiring. Account activation and provider withdrawals are not performed by this change.

## What the change connects

| Account or function | Implemented behavior | Authority that still applies |
|---|---|---|
| Personal Forex/Gold | Private selection of the nonretired Phase 3 definitions, frozen for one owner account, with finite expiry and a risk ceiling | Existing account policy, current Brain assignment, entitlement, fresh broker evidence, native sizing and protection |
| Gold Turbo | Personal demo/live capability; live lease is scoped to the actual account, policy, environment, permission expiry, risk limit and equity ceiling | Explicit local live opt-in, ordinary live permission, native risk calculations, owned basket/submission reconciliation |
| Evaluation | Named FTMO 2-Step and FundedNext Stellar 2-Step terms, source-bound loss calculation, separate challenge/verification setup | Actual approved program terms, account-specific automation facts, broker history, current equity and protective risk |
| Funded | Named profiles use a 5% cycle objective and close/pause behavior | Provider eligibility and recorded provider confirmation remain separate from reaching the internal objective |
| Instant | Persisted `PROP_INSTANT` mode, distinct policy, named FTMO/FundedNext profile selection, 3% objective | Provider-specific booked-balance trailing floors and cycle history; all current account loss and position limits |
| Payout review | Private provider decision reference, current flat snapshot, separate eligibility calculation and confirmation | No automatic payout request; a timer alone cannot create payout readiness for a named Phase 3 account |

The account setup, Brain assignment, current context validation, authorization producer, dispatch, MT5 command polling and profit-cycle management all include Instant. Its policy does not inherit Evaluation's larger risk settings. Legacy/custom programs and the Crypto/Cell47 routes retain their existing behavior.

## Private trial route

The previous selection-only path still required a measured release and qualified strategy set later in the pipeline. It therefore did not provide the owner's requested trial capability. This change introduces a separate, explicitly named owner trial admission rather than manufacturing a research result.

The profile is stored under `owner_forex_phase3_trial`. Its frozen content binds the owner, execution account, physical terminal identity, provider, environment, mode, policy version, revision, expiry, risk ceiling and exact strategy definitions. Only an administrator configuring their own account can create it. Saving remains paused. Starting uses the ordinary explicit account control and retains health, entitlement, current Brain, acknowledgement, reconciliation and live permission checks.

The producer reuses the existing authenticated dedicated MT5 investor feed and existing entry evaluators. It records the real feed identity. It does not describe investor-feed candles as the execution terminal's candles. A completed bar and fresh executable quote confirm the private candidate; a separate fresh quote from the actual execution terminal is checked before authorization and dispatch.

Candidates and confirmations are stored in `owner_forex_trial_signals`. They do not enter public `signals`, Telegram publication or subscriber qualification. Their plans remain `RESEARCH` / `SHADOW`, with no measured release ID. The admission result is `owner-forex-trial-admission/v1`, with null qualified-set identifiers. It authorizes the requested private trial only.

The ordinary AccountBrain, capital planner, native stop/target planner, account decision journal and certified transport still determine the executable order. Risk is reduced to the smallest applicable trial, current assignment, account policy and live-permission ceiling. Profile revocation, expiry or revision changes invalidate pending private entries. Revocation pauses new entries and preserves position management.

### Current candidate choices

| Mode | Private candidates |
|---|---|
| Personal | Gold H1 trend/RSI pullback; EURUSD H1 London range break; EURUSD H1 compression release |
| Evaluation / Funded | The three H1 candidates above, plus the H1 failed range break for EURUSD, GBPUSD, USDJPY and XAUUSD |
| Instant | The three H1 candidates above, plus the M15 confirmed rejection for EURUSD, GBPUSD, USDJPY and XAUUSD |

Gold Turbo is a separate Personal runtime profile. Its fast execution behavior is not a claim that it reproduces the owner's complete discretionary method or historical returns. The provided JPEG in this conversation was a screenshot of an earlier action plan, not a new terminal trade statement.

The private selection starts with the retained Gold H1 control. Selecting more candidates does not assert that combining them improves returns. Retired identities remain retired. No new strategy selection or parameter sweep is reported in this integration checkpoint.

## Provider accounting and evidence

The versioned profile factory and validation share the named program definitions. FTMO Instant cannot be assigned a Swing exemption. FundedNext automation facts are explicit account facts, including platform, USD account size and verified EA entitlement. Owner trial permission cannot override a provider restriction.

`track_phase3_mt5_risk` reads the current authenticated, owned terminal snapshot. It persists immutable deals and overlapping history coverage from an original flat baseline. The runtime reconstructs booked balances, closed-position profits, actual trading days and the current provider day, and reconciles the result to both current balance and open positions. Changed or omitted previously stored deals, foreign snapshots, missing coverage, unsupported cashflows and ambiguous clock history prevent entry admission.

Named Instant floors use booked-balance history, including intrasecond deal order, rather than substituting a floating-equity peak. A FundedNext post-withdrawal cycle carries its prior floor and reduced remaining cushion. The narrower same-month withdrawal reconciliation changes only the verified withdrawn-capital baseline; it preserves closed outcomes, peaks, loss streaks and loss halts. Deposits cannot be relabeled as trading returns.

The current approved terms are compared again at dispatch, including approval identity/time, Standard/Swing terms, automation permission and EA entitlement. An old context cannot retain revoked permission just because the policy version string did not change.

For FundedNext's server reset, the `HashiCalendar.mq5` export now includes the actual observed server UTC offset. The runtime requires fresh, account-bound clock evidence and does not guess a historical seasonal schedule. The existing approved IANA-clock path remains available where it matches the actual purchased terms. Ambiguous backfill across a clock change remains a reconciliation condition.

Quick Strike uses profits from fully closed profitable positions, with losing positions excluded from that denominator. Realized profits on an open partial position are not invented as completed-position profits. They can make current net realized profit exceed completed positive profit while a runner remains open; that does not create payout readiness because rewards require a flat account and a complete final reconciliation.

Reaching the internal objective can initiate close/cancel and pause without proving provider reward eligibility. Closing costs or price movement may leave the final booked balance below the objective; that state remains visible and requires review. Provider eligibility requires the applicable time, consistency, trade-history and account-status conditions, plus a separately recorded provider decision tied to the account/cycle and current flat evidence. No function in this change submits a withdrawal.

Official term sources used in the implementation are retained in `phase3-prop-programs.ts`, the program factory and the [research repair report](../phase3-repair-20261212/README.md). The purchased account contract remains the account approval source.

## Operator path after deploying this revision

1. Use the MT5 account setup and select Personal, Evaluation, Funded or Instant. Select the actual named provider program and stage for a prop account. Record the actual account terms and automation facts.
2. Install the matching bridge revision, including the updated read-only calendar exporter. Connect the intended hedging terminal and verify current balance, positions, orders, history, native symbol specification and quote.
3. For a private strategy trial, open **Owner Forex & Gold trial**, select the desired frozen candidates, risk ceiling and expiry, and save while paused. Existing owner access and account controls remain in use.
4. Use the ordinary account Start control when its existing requirements are satisfied. Read the private scan status for feed or candidate problems, and the account authorization/decision status for clock, accounting or execution-evidence problems. A published private candidate can still be blocked by those later account checks. Configuration alone does not submit an order.
5. Configure Gold Turbo separately on a Personal account when that runtime is desired. An enabled Turbo with active or uncertain state retains its entry guard; a disabled, flat, unconfigured Turbo does not block ordinary engine commands.
6. At a profit-cycle stop, reconcile the flat account and record the provider's actual reward decision/reference. The payout request itself remains with the provider. Use the explicit reviewed cycle reset after a withdrawal; a reset does not silently restart entries.

This work has not connected, started or traded a user account. The deployment and actual broker lifecycle remain distinct from isolated software checks.

## Verification and limits

Focused tests cover named profile parity, persisted mode/default policy, private owner-only configuration and publication, SQL load/commit/dispatch/native claim, stale and revoked permissions, actual execution quote freshness, native sizing, live risk/equity ceilings, exact provider floors, immutable history, withdrawal carry, separate reward confirmation and Gold Turbo's shared entry guard.

The final local combined run passed **363 tests** with no failures or skips: 112 TypeScript/SQL integration tests, 30 provider-database and Gold permission tests, and 221 Python Gold/native-runtime tests. Application and account-authorization type checks and the production build passed. ESLint reported zero errors and 29 existing warnings. These are distinct final runs; the earlier overlapping agent test counts are not added to them. Exact commands, log fingerprints and file fingerprints are retained in [verification.json](verification.json).

The provider tests use controlled fixtures and PostgreSQL-compatible isolated databases. The Python tests use terminal doubles; they did not connect to Windows MetaTrader or submit real orders. The MQL5 exporter was reviewed as source, not compiled in MetaEditor. Check the latest revision and Actions results on [PR #296](https://github.com/AbdiqafarHashi1/newhashibot/pull/296) before release. Any automatic source replay triggered by the changed runtime is an integration repeat on the existing declared samples, not new independent performance evidence. The database/functions release and matching Windows runner installation are separate from a GitHub merge.

No new public-data backtest is claimed by these software tests. The corrected sequential study remains unchanged: every 30-day scenario has **0/22 full modeled completions**. In the separately labeled fixed-offset FundedNext sensitivity, the Gold-only bounded-sprint 90-day scenario has **1/14** ordinary completions at **80.125 days**, and **0/14** under adverse costs. These are conditional historical simulations using borrowed broker receipts, not actual firm accounts. See [all corrected scenarios](../phase3-repair-20261212/sequential-v2-summary.json).

Consequently, the implementation can make an owner-authorized strategy available for private testing without establishing the commercial targets: frequent high-win-rate VIP signals, reliable sub-30-day two-stage completion, regular funded/Instant payouts, or 30% Personal monthly returns. Those targets remain unproven.

## Exact research continuation

Preserve the existing winning controls, negative results and reserved dates. Do not rerun unchanged failed rapid, failed-reclaim, generic basket or fixing hypotheses. The separately declared session-normalized momentum and currency-relative momentum candidates remain **declared, not implemented or measured**. Any next research worker must freeze their definitions and evaluation schedule before using new data, compare net incremental contribution to the existing mode-specific control, and report failures alongside successes. The private trial capability is not a replacement for that evidence.
