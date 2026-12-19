# Forex weekend entry policy and source diagnostics

Prepared against `7a592a624dc7dcee1a46d84e783a57ca16b84d4a` on 19 December 2026.
This work does not deploy or change live account settings by itself.

## Live findings

Read-only Supabase inspection around 03:48 EAT found eight `DATA_GAP`-enveloped
events in the preceding 12 hours. Three recorded an entry chase limit, one a
funding limit, two the older generic entry hold, and two a real source unavailable
check. The real source failures were on the ADA signal at 03:10:11 and 03:15:07
EAT. Every affected plan was subsequently closed or expired with no current
hold. The one remaining open plan in that read was an XRP watch with no hold.

The legacy event envelope is broader than a missing-price alert. Its original
events are immutable; the admin view now classifies the recorded cause and shows
whether that cause is current, recovered or belongs to a closed/expired plan.

The 03:35, 03:40 and 03:45 EAT scans covered 14 instruments but marked
`GBPUSDUSDT:5m:BYBIT_OBSERVATION_INVALID`. Zero-range source bars produce no ATR
and are unsuitable for a new strategy observation. Native history validation
still proves the individual bars; those bars now remain available for existing
reference-position tracking instead of being discarded as a feed gap.

The preceding shared-cooldown release was already deployed: market-scanner 217,
account-signal-authorization 13, binance-testnet-execution 184,
conditional-watch 13 and telegram-orchestrator 93 were ACTIVE. This change builds
on that release and preserves provider backoff and rate limits.

## New-entry policy

The owner's no-weekend rule applies to the economic market, including native
Bybit Forex/Gold perpetuals even when the venue quotes them continuously.

| Rule | New York local time |
| --- | --- |
| New Forex/Gold entries pause | Friday 16:59 |
| Forex can become eligible again | Sunday 17:05 |
| Gold/metals can become eligible again | Sunday 18:05 |

These are weekly policy boundaries, not a guarantee of provider availability.
Existing fresh quote, spread, data, cost and provider-session checks still apply.
New York DST is resolved separately at both ends, including the transition
weekends. For the December 18–20 weekend, Nairobi times are Saturday 00:59,
Monday 01:05 for FX and Monday 02:05 for Gold.

The ordinary-session reference is OANDA's published hours:
<https://www.oanda.com/us-en/trading/hours-of-operation/> and
<https://www.oanda.com/uk-en/trading/hours-of-operation/>. The policy does not
claim that Bybit adopts OANDA's session; it intentionally pauses new exposure
while the ordinary underlying markets are closed.

Scalp, Intraday and Swing switches are independent of this pause. Crypto keeps
its existing availability. Existing positions continue through the unchanged
price observation, SL, TP, break-even and timeout paths. Unentered Forex watches
are invalidated when the weekend begins. Swing plans whose declared hold would
cross the closed weekend are held using the same DST-aware rule.

## Enforcement and display

- Discovery excludes closed Forex/Gold assets before requesting their feeds.
- Fresh source admission repeats the check for every track.
- The plan-table trigger rejects a new or newly activated weekend Forex plan.
- Final publication authority blocks a queued entry message that crosses the
  close; existing lifecycle messages still call their original authority.
- The execution release consumes the same private SQL and TypeScript helpers
  immediately before authorizing a new account entry.
- The admin refresh adds at most 50 diagnostics from the previous 24 hours, with
  an indexed lookup and no new polling or event rewriting.
- `forexWeekendPublicationSlot()` exposes one stable Friday-close key and one
  Saturday-review key. The Telegram release owns message generation and queueing.

## Release integration

Apply `20261219004806_forex_weekend_entry_policy.sql` before the admin-demo
execution migration. It adds private invoker helpers, a plan trigger, a bounded
admin overview field and two existing-authority wrappers. It does not modify
Beirut, stored trading history, owner settings, risk limits or credentials.

Deploy all Edge Functions whose bundles import the changed shared modules. The
main entry points include market-scanner, conditional-watch,
account-signal-authorization, binance-testnet-execution and telegram-orchestrator;
the release packaging dependency graph should determine the complete affected
set. Publish the frontend to show the new diagnostic detail.

Useful readback after applying the migration:

```sql
select
 hashibot_private.forex_weekend_entry_allowed('forex','2026-12-19T00:45:00Z','EURUSDUSDT') as fx_weekend,
 hashibot_private.forex_weekend_entry_allowed('forex','2026-12-20T22:05:00Z','XAUUSDT') as gold_before_reopen,
 hashibot_private.forex_weekend_entry_allowed('forex','2026-12-20T23:05:00Z','XAUUSDT') as gold_reopened,
 hashibot_private.forex_weekend_entry_allowed('crypto','2026-12-19T00:45:00Z','BTCUSDT') as crypto_weekend;
```

Expected values: false, false, true, true. Also inspect scheduled scanner output
for ten crypto assets during the pause and check actual current holds separately
from historical diagnostic receipts.

## Verification

The focused runtime/database command passed 39 tests. It covers the actual new
migration on the current predecessor database fixture; SQL/TypeScript parity
through both DST transition weekends; final publication queue admission; blocked
new plan insertion and watch activation; permitted updates and closure of an
already ACTIVE plan; weekend discovery without changing style settings; and
flat native candles remaining usable for monitoring without creating a setup.
The existing deployment, Part 1 risk and MT5 contract checks passed another 13
tests. The full application TypeScript check passed, and the changed admin
component passed the repository's ESLint configuration.

```bash
node --import tsx --test tests/aiPolicy/forexWeekendPolicy.test.ts tests/aiPolicy/forexWeekendPolicy.database.test.ts tests/aiPolicy/bybitMarket.test.ts tests/aiPolicy/strategyGptRuntime.test.ts tests/aiPolicy/gptFirst.test.ts tests/aiPolicy/aiOpportunityRuntime.test.ts
```

No live order, channel post, migration, settings mutation or deployment was made
as part of this isolated implementation. Root performs the coordinated release.
