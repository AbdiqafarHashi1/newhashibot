# Owner Bybit demo signal sampling

## Purpose and scope

The ordinary execution account path consumes account-targeted AI opportunities.
Strategy + GPT signals target the subscriber signal profile, and previously had
no execution projection or timely dispatch path. The owner demo can now mirror
fresh **published** Bybit-native signals under an explicit private approval.

`hashibot_private.ai_demo_signal_mirrors` binds that approval to the administrator
who owns the account, its Personal Bybit DEMO environment, native identity,
immutable account identity and execution instance. It is not an editable policy
JSON switch and is not readable or writable by browser roles or service-role
table access. The administrator Edge handler calls the narrowly scoped,
service-only `configure_ai_demo_signal_mirror` RPC with the current AI policy
version. Its enable/disable action is audited. The signal loader mints the
current approval, includes it in the evidence hash, and admission and commit
require the same approval. A changed identity, removed approval or live
environment cannot inherit the permission.

The admin account controls show **Demo signal sampling** and the actual
running/paused state separately from certification. They show whether Scalp,
Intraday and Swing source generation are enabled. The mode makes no statement
that an order was filled or that the account passed certification.

## New-entry behavior

- Canonical ACTIVE publication precedes projection. A candidate, shadow plan or
  unpublished signal cannot create a demo job.
- Discovery projects and drains immediately, before the next paid context
  refresh. The lifecycle watcher retries eligible projection idempotently.
- The demo drain authorizes every eligible pending job separately and reloads
  outstanding reservations. Ordinary accounts keep objective ranking.
- The demo uses the published signal profile instead of account style/rank
  selection. The saved per-trade percentage, allocated capital, realized-loss
  reconciliation, maximum leverage and fixed source stop/targets remain in force.
- Account daily-count, cooldown/session selection, aggregate/correlated risk,
  concurrent-position tiers and synthetic daily/total loss-halt selection do not
  filter this test sample. There is no account same-symbol time cooldown.
- This does **not** remove the shared public signal-generation budget, public
  channel daily quota, or provider request throttling.

Existing one-way positions/reservations on the same symbol still prevent
overlapping entries. Duplicate signals, ambiguous orders, incomplete inventory,
missing native protection, inactive permissions, stale source/provider evidence,
unacceptable source-to-native price basis, chase, spread, net costs, provider
quantity/notional minima and insufficient margin remain visible rejections.
The preliminary Bybit margin estimate yields to the canonical cost-aware
Capital Manager only when both the current demo approval and AI capital
constraints are present. Native sizing and final adoption enforce the result.

Published strategy execution remains bounded by the original 90-second
admission quote/reference checks and any tighter canonical signal expiry.
Refreshing quotes cannot revive an expired signal. The Forex/Gold weekend
policy uses the economic market even for 24/7 perpetual symbols; existing
position management remains active.

Demo sampling returns and drawdown should be labelled as trade-quality samples.
They do not represent a portfolio following the normal allocation, concurrency
or loss policy. A large theoretical sample can still be incomplete because a
single account has finite margin and cannot safely open overlapping one-way
positions in the same symbol.

## Operational checks

Apply `20261219004806_forex_weekend_entry_policy.sql` before
`20261219004824_admin_demo_signal_mirror.sql`. Deploy the changed authorization,
adoption, discovery and admin Edge dependency bundles before enabling the private
approval. The separate native funding-cost correction must also be deployed:
strategy funding ceilings are limits, not unconditional charges.

The activation RPC does not change normal account policy values, native capital
baseline, credentials, runtime controls, entitlement or certification flags.
Read the saved status after activation. Confirm an actual future native order
and protective stop from the normal account lifecycle before claiming a fill.
Do not replay expired screenshot signals.

The reviewed owner account had a healthy Bybit demo connection with execution
enabled and runtime START. Its Bybit preferences selected ALL with ten crypto
symbols and four Forex/Gold perpetuals. The four Forex/Gold symbols had **no**
private `ai_bybit_permissions` rows at review. The owner subsequently confirmed
that these four native contracts are available on the connected demo and the
required agreements are accepted. Record that through the existing manual
administrator attestation workflow with an explicit owner-confirmation reference;
do not describe it as a native API eligibility receipt or infer it from a generic
API-trading switch. The original DRAFT readiness
label is not a fill/certification receipt and is left unchanged.

## Focused verification

`demoSignalMirror.database.test.ts` applies the real predecessor migrations and
this migration in PGlite, then exercises paid context, strategy admission,
canonical publication, owner-only projection, duplicate projection, revocation,
identity changes and expiry. It also exercises the real daily-entry trigger
beyond three samples while ordinary quota still blocks, and compares SQL/TS
capacity with three existing positions. The private commit validator recomputes
reconciled eligible cash and rejects forged risk, margin, leverage and scope.

`demoSignalMirror.test.ts` drives real admission, canonical authorization,
Capital Manager and final adoption: sample mode keeps the same per-trade size
after normal position/loss caps are crossed; narrow stops use affordable native
sizing; other accounts/environments, stale/expired inputs, duplicates, pending
orders, costs, chase and zero margin still fail. `demoSignalDrain.test.ts` runs
the production drain and proves each style is authorized sequentially with
fresh reservation reads. The existing ordinary account, A+, physical capacity,
strategy runtime and strict drain-contract tests remain passing.

## December 20 Binance testnet funding estimate

Apply `20261220073400_binance_demo_funding_estimate.sql`, then release the matching
`binance-testnet-execution` and `account-signal-authorization` bundles. Strategy+GPT
owner testnet mirrors reserve the absolute observed Binance rate per potential
hourly payment from the next funding timestamp through the maximum hold. Reject
estimates above the original ceiling. The fee, spread and depth costs are
separate. Future funding may differ. Other origins retain their full-cap rule.

Regression case from the 10:31 EAT intraday decision, December 20. With 29
minutes to funding, 4 hours maximum hold, 1 bp last rate and 30 bp ceiling,
reserve 4 bps. Verify this in both TypeScript and PostgreSQL with
`node --import tsx --test tests/aiPolicy/signalOutcomeAndTestnet.test.ts tests/aiProvider/demoSignalMirror.database.test.ts tests/aiPolicy/demoSignalMirror.test.ts`.
Check the next naturally published strategy against each demo's fresh decision,
fill and stop evidence. Do not replay older jobs. To revert, restore both earlier
bundles and the prior reserve function from the testnet sampling migration.
