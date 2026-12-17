# Signal Mode setup handover — 16 December 2026

## Scope and current proof

This change prepares HashiBot's Signal Mode setup and secure connection controls.
It does not activate a schedule, approve spending, call a paid model, publish a
Telegram message, enable payments or place an order. No production migration was
applied by this workstream. The shared Beirut application, Auth accounts, storage,
menus, orders and integrations were not changed.

The setup screen reads current connection, room, budget and schedule state.
An empty named Vault setting does not establish that an existing Edge environment
lacks credentials. Use authenticated runtime inspection before requesting a
replacement key.

## Admin journey

The default `/admin/telegram?tab=setup` screen presents one next action, existing
connection source, presence, authentication proof and actual generation/delivery
receipts separately. Password fields are never populated from the server and
blank input preserves existing settings. An existing Edge connection can be
checked without copying it or changing its source.

OpenAI verification uses `GET /v1/models/{configured analysis_model}`. Telegram
verification uses `getMe`. Neither check proves billing credit, room permission,
message delivery or profitable strategy performance. A changed analysis model
invalidates the displayed current-model proof.

Explicit credential saves use HashiBot's private Vault-backed settings. Server
environment values remain the fallback until an explicit saved override exists.
New/replaced saved credentials are unavailable to runtime consumers until the
saved revision passes authentication verification. Saving an OpenAI key pauses
the shared allowance. Saving/replacing a Telegram bot clears old room permissions
and pauses HashiBot destinations; missing webhook and worker secrets are created
on the server. Browser output contains only presence flags and safe bot/model
identity, never keys or internal security tokens.

The connection actions require a confirmed, active HashiBot administrator. Their
service-only SQL routines repeat that authorization, enforce revision checks and
write only safe audit metadata. Shared Beirut profiles confer no authority.
Credential-bearing URL exceptions are removed at Telegram helper, response and
persisted-error boundaries.

Channel permission verification now remains paused. A separate **Enable posting**
action opens a verified room. The bot token and revision come from the same
snapshot; the database rejects verification after a concurrent credential change.
The existing explicit Admin DM test still sends a real test and enables that DM.

## Runtime and cadence

Hourly AI-origin opportunity discovery runs through `market-scanner`, invoked by
the existing `scheduled-market-scanner` job. `intelligence-engine`'s scheduled
action is optional editorial content at its existing Nairobi-time slots; it is
not the hourly opportunity generator.

The setup screen can prepare these **existing, unique, already-paused** jobs:

| Job | Pilot cadence | Purpose |
| --- | --- | --- |
| `hashibot_scheduled_market_scanner_5m` | `0 * * * *` | Shared opportunity discovery; the existing name is retained to prevent duplicate jobs |
| `hashibot_conditional_watch_1m` | `* * * * *` | Saved conditions, observed entry and AI-origin lifecycle/outcome progression |
| `hashibot_reporting_1m` | `* * * * *` | Canonical delivery queue |

Preparation keeps all three paused, preserves their existing commands and
credentials, and does not alter any other job. It rejects missing/duplicate jobs
or an already-active selected job. Native account monitors, optional briefs,
commerce and Beirut cron work remain outside this action.

`evaluate-signal-outcomes` is additional only when legacy signal modes are being
verified. Membership reconciliation is additional for the paid-admission test.
The readiness screen resolves the same saved runtime authority as the workers.
An AI-only Crypto pilot checks one selected VIP room, one hourly scanner, the
minute watcher/reporting jobs, current source approval, model/role, shared
allowance, eligible consumer demand and the actual catalogue. It does not require
Forex acquisition, four rooms, all legacy strategies or optional editorial and
membership jobs. Missing proof stays a blocker; connected delivery remains
explicitly unproven until its separate genuine receipts are observed. Full hybrid
mode retains its broader readiness checks.

The AI source editor offers a local paused pilot draft: Crypto only, one-hour
interval, 24 daily reviews, five symbols per pass, one plan per response and
2,000 output tokens. The administrator must review and save it. A current budget,
credit period, enabled analysis role and valid model price remain mandatory.
No opportunity is a valid analysis result; no signal quota or forced outcome is
introduced.

### Explicit service start and connected checks

The setup screen now provides the final **Start Signal Mode** action, after the
owner has saved and checked the OpenAI key and Telegram bot, verified the selected
VIP channel, and approved the actual API credit dates and spending caps. Model
selection and verified price maintenance remain collapsed advanced controls; the
prepared model prices are not an ordinary owner-input requirement.

Start reads the saved configuration again, checks both credentials without
generating text or posting a message, and rejects incomplete, expired or
unavailable prerequisites. It enables only the selected VIP content masters and
rooms, preserving their saved category switches. It explicitly resumes the
prepared analysis role, approves the existing bounded source for the selected
markets, and saves the matching publication runtime. The source approval cannot
outlive the credit period, verified model prices or 30 days.

Before admitting discovery, it reads current server readiness. It then enables
the existing plan watcher and reporting jobs, updates the scanner's market and
hourly controls with an optimistic concurrency check, and enables the existing
hourly scanner job last. A fresh overview and readiness read must confirm the
complete service before the screen reports success. An uncertain or failed step
stops the sequence without an automatic retry; already-saved settings remain
visible for review. Account trading, payment settings, optional editorial jobs
and unselected audiences are outside this action.

**Pause new discovery** closes scanner admissions first, pauses the hourly job,
sets the runtime to Off, and reads the saved pause back. Existing plan tracking,
delivery and account protection remain available. The separate manual market
review button calls the authenticated scanner once within the saved allowance.
It reports a genuine no-opportunity result as completed analysis and rejects
held or unconfirmed results. The plan/delivery check follows saved plans and
processes a bounded existing queue; it can send previously approved messages.
Neither button manufactures an outcome or treats queue processing as a Telegram
delivery receipt. Opening and refreshing the page perform no activation.

### Saved runtime controls

The secure setup screen also owns non-secret runtime controls. **Prepare paused
AI-only Crypto pilot · 5 symbols** explicitly saves `OFF / AI_ONLY / crypto / 5`
with an optimistic revision check. It never changes the source programme,
allowance, room posting, schedules or account controls. A separate save can select
`SHADOW` or `PUBLISH` only with a current approved matching AI source programme;
AI plus approved strategies also requires current GPT review approval.

Before the first saved override, a valid explicit Edge `SHADOW`/`PUBLISH` lane is
preserved. With no valid lane, new discovery is off. A failed/invalid settings
read fails closed and never falls back to an active environment setting or the
old scanner pipeline. Once an administrator explicitly saves, the database row
is the common authority for scanner, watcher, canonical publication, diagnostics
and readiness.

AI-only mode invokes one original AI discovery pass. It skips native/legacy
strategy coordination, the extra private forward pass, legacy minute discovery
and the hourly wrapper's isolated Prop wake. Selected markets and the numeric
crypto ceiling narrow candidates **before** screening requests. The five-symbol
pilot can acquire four timeframe histories per selected asset; its monetary
allowance remains the existing authoritative budget reservation. Crypto-only
new discovery cannot fetch Forex data. Request hints can only narrow saved scope.

The database repeats the pause/market check for new AI claims, paid reservations,
WATCH/ARMED activation, execution projection and subscriber dispatch. New legacy
admission and pending-to-entry transitions are also fenced. An already-reserved
paid request may finish and settle within its existing allowance after a pause;
that does not authorize a new entry or delivery. Existing ACTIVE AI and conditional
plans continue observing their pinned source and real outcome under OFF, without
new execution projection. Pending legacy invalidation records a policy transition
at wall-clock time while retaining the genuine last observed market bar. A
rejected/concurrent CAS cannot fall through to next-open entry.

Native/legacy reference state machines have their own management pass. Any runtime
override is refused while those state machines contain open lifecycles, so changing
this selector cannot abandon them. Native provider protection remains independent.
The minimum watcher/monitor jobs needed for an existing position must remain
available; a saved runtime pause is not an instruction to stop its protection.

All active OpenAI generation and Telegram token consumers use the common server
resolver. A Telegram store outage cannot abort native provider management:
optional notification token loading returns unavailable. Durable canonical
publication instead returns a retry, and media processing remains queued, rather
than declaring a transient store outage a missing credential.

## Organized content

### Customer access and invitation recovery

The same Signal setup page includes **Customer access to Free and VIP channels**.
This reports saved bot registration, the membership worker and the enabled,
permission-verified customer rooms separately from analysis readiness. A Crypto
pilot is not presented as a complete paid two-channel launch: the UI identifies
when Crypto VIP or Forex & Gold VIP is still unavailable.

**Start customer access** prepares only `hashibot_telegram_membership_1m`, registers
the membership callback with Telegram, inspects the exact registered endpoint,
records proof for the saved bot revision, and then enables the minute worker.
Both the handler and its SQL controls reject a changed or unverified connection;
fresh readback must confirm activation. The explicit start can lead to invitations,
restored access or expired VIP membership removal when the scheduled worker runs.
It does not enable signal discovery, payment collection or other jobs.

The membership cron command resolves the current verified worker credential from
private Vault settings on each run. It cannot retain an obsolete copied token
after a connection rotation. Preparation alone is paused and sends no provider
request. The SQL migration creates definitions only; it does not install, start
or run the job. All status output contains booleans and safe configuration, never
the bot token, worker secret or private channel IDs.

Free channel permissions and the Free master content policy can already be
enabled independently through Channels & health and Content & destinations.
Selected AI previews and their follow-ups use the existing canonical reporting
worker. Optional briefs and education retain their own approval and schedules.
Verified payments remain the authority for paid VIP access and join requests;
a connected bot or enabled room cannot create a paid entitlement.

A linked customer now has **Request new invitations** on Telegram access. This
repairs the expired Free invitation path: Free invitations previously entered
`ACTION_REQUIRED`, while the recurring membership sweep covered VIP only.
The new request queues a bounded check for the authenticated customer's own
current entitlement and enabled verified audiences. VIP requests still require
canonical payment authority. Pending requests and a ten-minute cooldown prevent
repeated clicks from creating duplicate invitation work. The customer response
states that work was queued, rather than claiming an invitation was delivered.

The owner can complete normal configuration from `/admin/telegram?tab=setup`:
bot and OpenAI credentials there; room IDs and permissions in Channels & health;
spending cap and Free/VIP choices in content controls; optional Forex credentials
in the Forex section; and customer access in its explicit start section. Links
from the same page reach payment connections/prices, trading providers and account
modes/rules. No ordinary setup step requires entering an internal worker secret
or editing SQL.

The existing canonical work identities and editorial slot reservations retain
their deduplication. A watch or first active plan is the primary message;
subsequent confirmations and lifecycle updates resolve an acknowledged original
receipt for the same audience and actual room. Telegram replies use
`allow_sending_without_reply=false`. A room remap cannot start a second root for
a previously acknowledged plan. Outcome updates with no original are held.

Edits separately require the reserved work item and an earlier delivered receipt
with the original room and message ID. A colliding numeric message ID in a new
room cannot authorize an overwrite. Missing originals never fall back to a new
standalone post. Admin operational alerts are rejected in subscriber audiences
even if an old content toggle would otherwise allow them. Existing per-audience
content switches and pause/discard rules remain effective.

## Deployment and safe connected check

Apply the reviewed migrations in this order, reconciling each filename with the
version actually recorded by the migration tool. Do not rewrite applied history:

1. `20261216132936_signal_secure_connections.sql`
2. `20261216132944_signal_channel_threads.sql`
3. `20261216132951_signal_paused_setup.sql`
4. `20261216140245_signal_runtime_settings.sql` (this follow-up; apply only after review)

The local test fixture references those exact filenames; update the references
when the release operator reconciles recorded timestamps.

Generate the changed-function closure list and its count from the **final
integrated source tree** and the current live baseline. Do not reuse the initial
17-function list: the runtime follow-up also changes the scheduled scanner and
shared dependencies. Deploy exact relative import closures, preserve existing
JWT settings, and record per-file hashes and function versions. The ignored local
closure evidence files are advisory; final payloads must come from the integrated
release tree after the separate account-preference change.

After deploying `intelligence-engine`, use its existing internal/admin
authorization to POST the explicit action:

```json
{"action":"connection_status","verify":true}
```

This route is reached only after existing authentication. It reports runtime
presence/source, optional fresh OpenAI model and Telegram identity observations,
and safe runtime-lane status. It never writes verification, posts a message or
calls generation. Its failure handling returns directly before the engine's
generation and error-notification paths. Unknown explicit actions are rejected
rather than defaulting to generation. Use the established scoped cron authority;
do not rotate the shared project's service credentials for this check.

Only after this inspection should the administrator be directed to a missing
credential field. The subsequent sequence is one room permission check, explicit
spending approval, paused pilot program preparation, the explicit service Start,
then inspection of genuine analysis, linked delivery and eventual market outcome
receipts. The Start action enables tracking and reporting before discovery so
the owner is not left needing a manual backend change to obtain those receipts.
Native trading and public payment collection remain independently gated.

## Validation

- Application TypeScript check: passed.
- Strict TypeScript check of the new server settings, inspection and reply
  modules: passed.
- Local Edge dependency bundling: all 44 functions passed; external runtime
  imports were not executed.
- Targeted settings/security, Telegram policy/delivery, acquisition, existing AI
  spending guards, readiness and lifecycle suites: 50 tests passed.
- Actual SQL in PGlite: all three scenarios passed, covering service/admin ACLs,
  confirmed HashiBot membership, optimistic revisions, generated internal tokens,
  paused room proof, preservation of shared-profile data, same-room replies and
  edits, orphan holds, admin-only operational alerts, unique paused pilot jobs and
  unchanged other-mode/Beirut cron commands.
- Independent agent review reran the nine new runtime/security cases and three
  SQL scenarios and found no remaining blocker in that reviewed scope.
- Runtime follow-up: seven actual endpoint/helper/readiness cases passed, including
  missing/failed settings, AI-only dispatch, no Prop wake and current status.
- Runtime follow-up: three actual PostgreSQL scenarios passed for admin/service
  ACLs, inert revision-checked saves, true policy-time invalidation, conflicting
  and rejected CAS, active lifecycle continuation, current AI claim/budget/entry/
  projection gates, and shared-data preservation.
- The real discovery test with a full roster acquires only five Crypto symbols
  (20 unique timeframe requests), never calls the failing Forex reader, makes one
  mocked model request, and preserves the saved policy hash. Expired approval
  performs no acquisition or generation.
- Updated affected discovery/lifecycle/setup/readiness tests: 32 passed. Existing
  paused endpoint and commerce/access guards: nine passed.
- `git diff --check`: passed.
- Service-start follow-up: ten behavioral cases passed for ordering, preserved
  category choices, credential rechecks, allowance/price expiry, partial schedule
  failures, concurrent scanner updates, honest final readback, pause preservation
  and manual no-opportunity/held results. Existing setup/runtime tests also passed
  (26 tests in that combined run).
- The actual `phase-o-agents` HTTP handler passed an offline test verifying that
  only an authenticated administrator can resume the role, current price records
  remain mandatory, and ordinary model-maintenance saves do not clear a pause.
- The application TypeScript check passed after the service-start changes.
- Customer-access follow-up: six mocked handler tests and four actual PostgreSQL
  cases passed, covering administrator authorization, revision races, dynamic
  credential rotation, scoped paused cron preparation, fresh webhook and room
  requirements, honest readback, secret redaction, self-scoped Free invitation
  recovery, nullable access start dates, paid VIP authority and retry bounds.

These are implementation and isolation checks. They do not claim a paid model
response, Telegram delivery, current Forex feed, provider trade lifecycle or
payment confirmation has occurred.

Official protocol references: [OpenAI model retrieval](https://developers.openai.com/api/reference/resources/models/methods/retrieve/)
and [Telegram Bot API](https://core.telegram.org/bots/api).
