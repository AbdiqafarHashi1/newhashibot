# Admin demo signal sampling and channel completion

## Owner request and release boundary

The owner explicitly requested every eligible newly admitted subscriber signal
to be sampled by their specific Bybit **demo** account, including Strategy + GPT
and Scalp, Intraday and Swing, without discretionary trading cooldowns. They
also requested a Forex/Gold weekend pause for new entries, Friday closing and
weekend guidance, useful upgrade links in Free and VIP, clearer full-target
outcomes, usable scalp entry timing, and publication on the actual Bolt domain.

This follows merged releases #331 and #332. Those releases activated strategy
collaboration and repaired shared provider cooldown persistence. The first ADA
and LINK subscriber signals had one full target and closed after reference
target observations. They did not establish Bybit account fills: the subscriber
source and original AI account source were separate.

## Required behavior

- An explicit account-bound owner demo opt-in allows the admitted VIP signal
  source to reach the existing Bybit execution path without changing its origin.
  Customer, live and Prop accounts keep their existing source/risk authority.
  No expired historical signal is replayed to manufacture a test fill.
- The opted-in demo bypasses discretionary sampling counts/cooldowns and
  portfolio/position sampling caps. Current quotes, immutable entry bounds,
  native quantity/margin rules, order deduplication, protective orders and
  provider rate-limit back-off remain required. A missing fill needs an actual
  recorded reason; a signal milestone is not broker PnL.
- Scalp, Intraday and Swing are explicitly enabled in the source program,
  including the one-hour trigger frame needed for Swing. Public conditional
  posts remain off. Existing position management continues independently.
- Forex/Gold new-entry policy follows Friday16:59 through Sunday17:05 in
  America/New_York, including DST. Native Bybit perpetual trading availability
  does not override the owner's weekend policy. Existing stops, position
  monitoring and closures continue. Weekend closure must not be presented as
  an unexplained data failure.
- A five-minute strategy entry deadline is displayed separately from the
  stricter publication/current-quote freshness checks, with the immutable
  allowable entry range. Users skip an expired or out-of-range entry; targets
  and price bounds are not widened to keep a signal alive.
- A single full target is labeled TARGET HIT. TP1 and TP2 remain for actual
  split-target plans. The canonical outcome history is not rewritten and
  losses remain in complete performance records.
- Free uses the actual hashibot.app VIP link. A specific bounded, approved
  execution invitation is allowed in VIP; general arbitrary sales content is
  still restricted. Scheduled Friday close/weekend guidance and an explicit
  one-time launch edition use canonical publication deduplication and delivery
  receipts. SL outcome routing remains Admin-only.
- Every release includes the existing Bolt project and actual hashibot.app
  domain. The stable deployment branch is updated from reviewed main without
  overwriting owner edits. Website publication and domain receipt verification
  are required after source synchronization.

## Verification and deployment order

Use focused real SQL/runtime fixtures for demo scope, expiry, source identity,
current-price entry, weekend/DST boundaries, preserved active management,
invitation authority/caps and single-target versus runner formatting. The
hosting check exercises fast-forward source updates and rejects owner-edit,
stale-main and tampered-provenance cases. Exact source/package application build
parity is checked; fixture builds are never production uploads.

Required final-head hosted checks govern merge. Apply only the additive
reviewed migrations; compare their stored SQL and preserve the existing ledger.
Deploy only changed emitted Edge packages, preserving authentication settings.
Then apply the owner-authorized account/style/editorial controls with expected
version and exact-account guards, verify those values, and invoke the approved
launch edition through its normal dispatch path. Observe real new signal,
execution and delivery receipts without replaying old entries or loosening
checks to obtain a fill.

Publish the same canonical release in Bolt and verify the actual domain's
`hashibot-release.json`, frontend routes and backend versions. The working
release report records actual CI, deployment, activation and observed broker
receipts; do not infer those outcomes from this specification.

## Final native-boundary review

The release review found two downstream checks that would otherwise reapply
older restrictions after the initial source/account decision. The native
adoption step now uses the same New York Forex/Gold week, including the period
after the former fixed UTC Friday cutoff. Its current-account truth check also
honors the exact fresh private demo sampling approval before disregarding
sampling drawdown pauses. Runtime health, available native margin, current
source/strategy fingerprints, per-order capital and ordinary/live/Prop stops
remain required. The regression exercises actual authorization through current
adoption truth and the provider adoption validator, including zero-margin and
expired/mismatched approval rejection.

Required hosted checks initially exposed two integration-fixture gaps: the
scanner now has separate immediate Strategy/GPT and original AI drain calls,
and transport fixtures needed the real calendar dependency and complete asset
identity. The checks now exercise every actual drain and retain all native
readiness assertions. A real private-preview defect was also corrected: its
clearly labelled synthetic Forex catalogue uses a fixed weekday design clock,
so owners can review formatting during weekends without any public calendar
bypass. These concrete failures justify the final-head CI rerun; no economic
study or historical strategy replay is repeated.

## Evidence limits

This is an engineering and forward-observation release. It does not rerun the
saved research, tune final holdouts, establish five signals per channel every
day, or demonstrate a profitable win rate. Reference target observations and
actual broker fills remain separate. Forex/Gold weekday execution availability
still requires current provider evidence when the weekly session reopens.
