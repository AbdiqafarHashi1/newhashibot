# Forex weekend policy and usable strategy entry windows

## Owner request and scope

The owner requested Scalp, Intraday and Swing availability, no new Forex/Gold
signals or execution entries over the weekend, and investigation of scalps that
closed after ten or fifteen minutes. This implementation supplies the shared
calendar and strategy-to-demo runtime hooks; the separately reviewed exact-account
demo authorization and deployment/configuration remain part of the combined release.

## Market policy

- Forex and Gold entry discovery stops Friday 16:59 America/New_York and resumes
  Sunday 17:05 in that zone. Winter Nairobi times are Saturday 00:59 to Monday 01:05.
  The policy applies to native Bybit TradFi perpetuals even though they quote 24/7.
- Scans omit closed Forex/Gold assets before candle acquisition and paid context;
  expected closure has `FOREX_WEEKEND_MARKET_CLOSED`, not a data-gap label.
- A precise SQL guard prevents new WATCH/ARMED/ACTIVE source plans over weekends.
  Source admission and public entry publication independently enforce the schedule.
- Already ACTIVE plans retain observation, stop/target processing and closure.
  Existing WATCH/ARMED plans invalidate before their next data acquisition.
- The former Swing guard assumed Friday 20:00 UTC and sampled hourly. It is replaced
  by the same DST-aware exact close; this removes the premature winter closure and
  catches a holding window that reaches the close between hourly samples.

## Scalp timing

The strategy contract already permits entry until five minutes after the completed
trigger candle, bounded by context/rank expiry. Its first message must publish
within 90 seconds of the admitted source quote. Previously the shorter publication
deadline appeared as the subscriber's entry deadline.

The text now shows the immutable allowed price range and actual entry deadline,
with an instruction to skip outside the range or after expiry. Forex deadlines are
also capped at the imminent weekly close. This does not broaden the range, extend
the plan, move a stop/target, remove the 90-second late-message guard, or weaken the
15-second Bybit quote freshness requirement. Entering later in the planned window
requires a new quote and the same cost/geometry checks in automated execution.

Observed ten/fifteen-minute scalp outcomes do not imply a timing defect. Maximum
hold is an expiry, not a minimum duration; a full target closes the whole signal.

## Runtime integration and activation

Newly admitted STRATEGY_GPT plans call the existing execution-projection RPC without
changing their origin or consumer profile. SQL decides whether the owner's exact
demo opt-in permits a mirror. Successful projections drain before a potentially
slow context refresh, only after the provider receipt was saved. The watcher can
retry eligible projection during the immutable five-minute window. It does not
replay expired plans or authorize ordinary customers by itself.

Apply `20261219010000_forex_weekend_policy.sql` before the demo-mirror migration.
Deploy every affected function bundle. The owner-approved configuration must include
`swing_enabled=true` and retain/add the`1h` trigger frame alongside`5m` and `15m`;
setting the Swing flag alone does not enable a missing frame. This branch performs
no production changes and does not bypass the source control RPC.

## Verification

Focused runtime and lifecycle tests cover winter/summer and both DST transition
weekends, no Forex reads or paid context on Saturday, continued crypto discovery,
exact holding boundaries, five-minute entry validity with fresh quotes, stale quote
rejection, expired message rejection, Friday deadline clipping, and projection
draining before paid context with provider-receipt failure handling.

A real PGlite database applies the migration, compares SQL and TypeScript calendar
answers, exercises the production trigger's new-entry denial and ACTIVE/closure
allowance, verifies the production table trigger, and checks role permissions.
These are engineering tests; no broker fill or performance result is fabricated.
