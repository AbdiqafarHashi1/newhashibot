# Signal Mode and Telegram readiness — 12 December 2026

## Outcome and phase order

The source contains the complete owner-approved **21-strategy Signal Mode release**, shared native/legacy arbitration, durable publication, separate paid market channels, Free samples and their follow-ups, market intelligence, and approved incentive machinery. This audit fixes concrete failures in recurring incentives, queued publication policy and subscriber descriptions. It adds a **read-only `SIGNAL_MODE_READINESS` Admin API** that identifies every configuration prerequisite before `scanner_config.is_enabled` can become the last activation switch.

**This is source and offline verification, not connected Telegram proof.** No scanner, schedule, campaign, channel, account or Supabase project was activated; no Telegram messages were sent. Numeric production chat IDs, current bot permissions, webhook status, deployed migrations and current controls cannot be inferred from an inactive/uninspected database. A source default is not a statement about a deployed database.

The owner's sequence is **performance research and best strategy selection → Phase 4 Admin UI → Supabase/backend deployment and provider connection → connected rehearsal and deliberate activation**. Existing internal labels such as “Phase O” describe code modules; they do not redefine the owner's Phase 4.

## Current approved Signal Mode lineup

Authority: [owner publication scope](../external-strategies/OWNER-PUBLICATION.md), [release catalog](../../../supabase/functions/_shared/vip-engine/release-catalog.ts), [native catalog](../../../supabase/functions/_shared/vip-engine/native-catalog.ts), and the final scope update in [the native release migration](../../../supabase/migrations/20261211072824_external_signal_native.sql).

The 21 IDs cover **109 strategy/instrument cells**: six native Spot rules × 15 instruments = 90; seven native FX/Gold rules cover ten cells; eight legacy IDs cover nine cells. Their instrument union is **15 Crypto instruments and five FX/Gold instruments**, although the scanner has a wider Forex watchlist. Watching a pair does not mean it has an approved publishing rule.

The shared 15-instrument native Spot list is **BTCUSDT, ETHUSDT, SOLUSDT, PEPEUSDT, XRPUSDT, DOGEUSDT, SUIUSDT, ADAUSDT, AAVEUSDT, TAOUSDT, BNBUSDT, LINKUSDT, AVAXUSDT, LTCUSDT, BCHUSDT**. The Spot PEPE symbol and USD-M perpetual `1000PEPEUSDT` are normalized for arbitration but keep separate price sources.

| Strategy ID | Frame | Approved instruments | Subscriber track / management | Paid channel |
|---|---|---|---|---|
| `EXT-SPOT-UniversalMACD` | M5 | All 15 native Spot instruments | Swing label; native ROI/indicator exit | VIP Crypto |
| `EXT-SPOT-PowerTower` | M5 | All 15 native Spot instruments | Intraday; native ROI/indicator exit | VIP Crypto |
| `EXT-SPOT-ADXMomentum` | H1 | All 15 native Spot instruments | Intraday; native ROI/indicator exit | VIP Crypto |
| `EXT-SPOT-Supertrend` | H1 | All 15 native Spot instruments | Swing; native ROI/trailing/indicator exit | VIP Crypto |
| `EXT-SPOT-MultiMa` | H4 | All 15 native Spot instruments | Swing; native ROI/indicator exit | VIP Crypto |
| `EXT-SPOT-ReinforcedAverageStrategy` | H4 | All 15 native Spot instruments | Swing; native ROI/indicator exit | VIP Crypto |
| `FX-EXT-GOLD-MOMENTUM` | M5 | XAUUSD | Intraday; 2R or protective stop | VIP Forex/Gold |
| `FX-EXT-GOLD-VWAP` | M15 | XAUUSD | Scalp; up to 60 minutes | VIP Forex/Gold |
| `FX-EXT-GOLD-SBR` | M15 | XAUUSD | Intraday; 2.5R or protective stop | VIP Forex/Gold |
| `FX-EXT-STOCH` | M15 | XAUUSD | Intraday; structural stop or 2R | VIP Forex/Gold |
| `FX-EXT-LONDON` | M15 | USDJPY | Intraday; up to six hours or stop | VIP Forex/Gold |
| `FX-EXT-LONDON-M5` | M5 | USDJPY | Intraday; up to six hours or stop | VIP Forex/Gold |
| `FX-EXT-SR-RETEST` | M15 | GBPUSD, EURUSD, USDJPY, AUDUSD | Intraday; 1R or structural stop | VIP Forex/Gold |
| `crypto.daily-ema-trend` | D1 | ETHUSDT | Spot swing; daily trail/regime exit | VIP Crypto |
| `basis_shock` | H1 | AAVEUSDT | Intraday; source full-target plan | VIP Crypto |
| `spot_breadth` | H1 | DOGEUSDT | Intraday; source full-target plan | VIP Crypto |
| `swing_continuation` | H4 | SOLUSDT | Swing; up to six days | VIP Crypto |
| `CR-EMA-SCALP` | M15 | SOLUSDT | Scalp; up to 60 minutes | VIP Crypto |
| `FX-H1-PULLBACK` | H1 | GBPUSD, USDJPY | Intraday; up to four hours | VIP Forex/Gold |
| `FX-GOLD-H1-MOMENTUM` | H1 | XAUUSD | Intraday; up to two hours | VIP Forex/Gold |
| `FX-BALANCE` | M30 | XAUUSD | Intraday; up to four hours | VIP Forex/Gold |

All rows are version `1.0.0`. The owner release migration prepares `release_status=ELIGIBLE`, exact `enabled_symbols` and `publication_symbols`, `publication_enabled=true`, and `shadow_enabled=false`. Other catalog entries remain outside this release. A later Admin pause, narrower instrument selection or rejected release remains authoritative. The readiness API reports such differences rather than silently changing them.

These are publication permissions and native signal contracts. They do not establish account profitability, reproduce all original external strategies' performance, or change the independently selected Personal/Prop execution lineup. Current source rules and limitations remain in [external strategy sources](../external-strategies/SOURCES.md). Account performance conclusions belong to the Crypto and Forex/metal breadth reports in this folder.

## How an approved setup reaches a channel

1. `market-scanner` acquires the shared scanner lease. `VIP_ARBITRATION_MODE=PUBLISH` selects the combined native and legacy batches; `SHADOW` remains private. `CONDITIONAL_SIGNALS_ENABLED=FALSE` is an explicit pause.
2. Each lane reads its exact versioned strategy/instrument controls and actual source candles. The native Spot lane does not substitute perpetual prices. Forex/Gold uses the owner-controlled HashiBridge analysis feed, validated instrument/frame coverage and a complete, fresh economic calendar. Bad source evidence cannot create a confirmed entry.
3. `coordinateVipBatches` collects both lanes before either commits. `selectVipCandidates` groups normalized symbols within the paid market channel, abstains when qualified candidates disagree in direction, and ranks remaining setups by common trend/close/entry/stop/target geometry. Exact ties use stable IDs. Capacity is four native winners total and two legacy winners per channel per batch. Existing positions and watches constrain new entries. This is comparative setup quality, not a predicted win rate.
4. The database commits versioned state and canonical outbox work together. Native and legacy state use optimistic version checks; a failed native commit prevents the legacy commit. A watch can become confirmed, cancelled or expired only according to its source rule. Entry windows remain bounded and stale entries are withheld before delivery.
5. `canonical-reporting-worker` loads canonical truth, rechecks release/scope, audience and freshness, reserves each message part, sends through the channel resolver, and records an actual Telegram message ID before marking delivery. Repeated work does not blindly resend delivered parts. Rate limits and known retryable failures retry; ambiguous network submissions require reconciliation.
6. Native and legacy reference management continues from the recorded source for already-open references even after a strategy is paused. Stop/target/time/trailing/regime updates use their strategy's actual contract. A missing market observation is not invented as a win or loss. Native unrecoverable gaps follow the bounded recovery/grace policy and can become **UNRESOLVED**, with no fabricated exit price or R. Parent receipt checks keep cancellations and outcomes attached to the appropriate previously delivered setup/sample.

Source paths: [shared arbitration](../../../supabase/functions/_shared/vip-engine/unified-arbitration.ts), [native runtime](../../../supabase/functions/_shared/vip-engine/native-runtime.ts), [legacy runtime](../../../supabase/functions/_shared/vip-engine/runtime.ts), [publication worker](../../../supabase/functions/_shared/canonical-publication-worker.ts), [publication runtime](../../../supabase/functions/_shared/canonical-publication-runtime.ts). Prior source-scoped conditional-watch fixes remain intact.

## Exact destination and message matrix

The live numeric chat ID is read from `telegram_audience_configuration.chat_id` for the audience shown below. Both split VIP destinations require an enabled, permission-verified saved row. `TELEGRAM_CHAT_ID` and `TELEGRAM_FOREX_VIP_CHAT_ID` are legacy/setup hints; **they do not replace the verified split VIP rows**. Free/Admin retain their legacy environment fallback when there is no saved mapping, but the new readiness check requires explicit verified rows for all four audiences before declaring the entire configuration prepared.

| Message or workflow | Canonical destination / audience | Where its ID comes from | Timing and conditions |
|---|---|---|---|
| Crypto conditional watch, confirmation, cancellation/expiry | `vip_crypto` / `VIP_CRYPTO` | Saved VIP Crypto row; legacy hint `TELEGRAM_CHAT_ID` | Approved strategy/instrument, shared arbitration, source confirmation and fresh entry window |
| Forex/Gold conditional watch, confirmation, cancellation/expiry | `vip_forex_gold` / `VIP_FOREX_GOLD` | Saved VIP Forex/Gold row; legacy hint `TELEGRAM_FOREX_VIP_CHAT_ID` | Same release gates plus owner feed/calendar requirements |
| Native reference results, source ROI/indicator exits, stop/target/time exits, native trailing updates and unresolved results | Original paid market destination | Same saved split VIP rows | `VIP_NATIVE_REFERENCE_RESULT`, tied to the confirmed reference/receipt |
| Legacy Crypto full-target results; daily Spot trail/regime results | VIP Crypto | Same VIP Crypto row | `VIP_CRYPTO_REFERENCE_OUTCOME` / `VIP_SPOT_MANAGEMENT`; contract-specific, not universal automatic break-even |
| Legacy FX/Gold results | VIP Forex/Gold | Same VIP Forex/Gold row | `VIP_FX_REFERENCE_RESULT`; broker BID-chart reference, not a subscriber fill |
| Selected confirmed setup previews and sample outcomes | `free` / `FREE` | Saved Free row; legacy `TELEGRAM_FREE_CHAT_ID` fallback | First confirmed selection **per paid market channel per Nairobi day**: at most one Crypto plus one Forex/Gold sample, if qualifying. Entry/stop/target levels remain hidden. Sample outcomes follow the original sample receipt |
| Crypto market brief, watchlist update, digest, wrap | Free and VIP Crypto | Free + VIP Crypto rows | Typed evidence-backed `EDITORIAL`; market scope prevents crossing into the other paid market room |
| Forex/Gold market brief, watchlist update, digest, wrap | Free and VIP Forex/Gold | Free + VIP Forex/Gold rows | Same evidence policy; technical source failures remain Admin-only |
| VIP-access invitation embedded in Free intelligence/sample cards | Free | Free row | Published product link `https://hashibot.app/vip`; source offer text is $29/month or KES 3,500/30 days |
| Execution-service invitation embedded in the VIP morning brief | Respective VIP market room | Its VIP row | Once in that market's scheduled morning brief; link `https://hashibot.app/execution`, source offer $100/month. This does not start execution |
| Four-hour rotating Free education/access guide | Free | Verified Phase-O Free destination matching the canonical Free row | Six owner-approved templates, active campaign, enabled Growth role, bounded standing approvals, quiet hours and destination spacing |
| Other approved education, signal/outcome recaps, proof text | Explicit selected Free or market-specific VIP destination | Phase-O destination + canonical audience mapping | Evidence-backed draft and current bound approval required. Free redaction remains in force. A catalog/template helper alone is not an active recurring schedule |
| Approved upgrade/social-export promotional text | Free only for canonical channel publication | Matching verified Free destination | Task classification is preserved; paid-room promotional jobs are blocked |
| Generated charts/proof documents | Explicit approved destination | Verified Phase-O destination | Private until approved; Free document delivery is blocked pending separate redaction. No document is inferred to be sent merely because a draft exists |
| Membership invitations, `/start` recovery and access changes | Customer's linked Telegram identity / the entitled VIP rooms | `telegram_links`, membership/fulfillment records, configured audiences | Canonical membership worker and webhook. No synthetic payment or paid entitlement is created by Signal Mode |
| Customer-specific execution, protection and account lifecycle notices | Linked customer direct destination, with eligible Admin operational reporting | Active `telegram_links.telegram_user_id` for that customer | Separate execution/account evidence; never treated as a public signal result |
| Source failures, incidents, data-gap diagnostics, protection/certification truth | `admin` / `ADMIN` | Saved Admin row; legacy `TELEGRAM_ADMIN_CHAT_ID` fallback | Operational content only; no subscriber-facing stack traces or invented outcomes |
| Operator connection tests | Explicit requested verified audience / test destination | Saved mapping or dedicated test config | Explicit test action, not an automatic send from readiness inspection |

The older generic registry also contains `vip_execution`, `analytics`, `customer_direct` and `test`. Those names are not extra automatic Signal Mode sales destinations. The current versioned signal product uses the split VIP destinations above. Legacy direct-router helpers and old content templates must not be counted as active recurring jobs.

Intelligence's scheduled Nairobi times are **08:00 brief; 10:00 and 16:00 watchlist updates; 12:00 and 18:00 news digests; 22:00 market wrap**. Each slot is eligible for 30 minutes. Editorial delivery adds 2–12 minutes of jitter, two-hour channel spacing and 30-minute separation from trade alerts; actionable trade alerts take priority. Consequently these are generation windows, not guaranteed send timestamps. Source: [intelligence schedule](../../../supabase/functions/_shared/intelligence-schedule.ts), [intelligence publication](../../../supabase/functions/_shared/intelligence-publication.ts), and [channel spacing migration](../../../supabase/migrations/20261121111114_editorial_channel_spacing_unique.sql).

## Fixes made in this audit

| Observed source defect | Change and resulting behavior |
|---|---|
| Repeated editorial cooldowns consumed the five-attempt transport budget without a send | New lease-fenced `defer_editorial_publication_work` returns scheduling work to pending and refunds only that unsent claim attempt. Signals cannot use this RPC. Lost/expired leases and unbounded deferrals are rejected |
| All queued approved channel text was labeled `EDUCATION` | Preserve its Phase-O task: upgrade/social promotional work cannot bypass the VIP sales-content restriction; recaps retain their correct content class |
| Every recurring guide expired six hours after its original approval, although standing approvals can last a year | Evergreen approved education/product invitations retain their original approval timestamp without the inappropriate six-hour expiry. Time-sensitive market/recap copy still expires; current bound approval, revocation and expiry remain mandatory |
| Explicit campaign destination could silently become the canonical channel with the same audience label | Require the explicit destination ID to match the verified canonical audience mapping; mismatch blocks enqueue and is rechecked before delivery |
| Role/campaign/destination pauses or quiet hours could change while approved copy waited in the canonical queue | New `phase_o_canonical_publication_policy` rechecks current bound approval, task, role/job pause, campaign, destination rights and audience at delivery. Quiet hours defer without consuming transport attempts; revoked or paused content is held |
| Readiness could be inferred from broad booleans without checking the real release and guide approvals | Add `SIGNAL_MODE_READINESS`, safe schedule inspection and exact prepared-guide inspection. Six currently bound, eligible guide templates are required; no secrets or cron command/header values are returned |
| Scheduled VIP execution-service CTA used a modulo condition unreachable at the configured generation hours | Bind it explicitly to the scheduled morning brief; other intelligence does not repeat it |
| Guide/CTA copy implied universal separate PAPER ENTRY, performance-driven prioritization or automatic break-even | Describe actual strategy-specific confirmation, entry deadlines and reference management. A chart outcome does not claim an account fill or changed broker stop |

Migration: [20261212160000_signal_editorial_readiness.sql](../../../supabase/migrations/20261212160000_signal_editorial_readiness.sql). It defines functions only; it does not activate any job, agent, campaign or scanner. Existing persisted guide drafts are immutable approval artifacts; when preparing the later Admin rollout, use the updated source guide preview/configuration flow to issue current bound templates instead of assuming old stored text changed automatically.

## One final scanner switch: what must already be prepared

Call authenticated Admin action **`SIGNAL_MODE_READINESS` on `phase-o-agents`**. The handler is after the existing Admin authorization guard. Its implementation is [signal-mode-readiness.ts](../../../supabase/functions/_shared/signal-mode-readiness.ts).

The response includes `scannerOnlyConfigurationReady`, `PREPARATION_REQUIRED` / `PREPARED_SCANNER_PAUSED` / `CONFIGURED_SCANNER_ON`, exact source/prepared strategy counts, per-strategy pause/scope state, actual configured channel IDs, feature blockers and `finalSwitch.key = scanner_config.is_enabled`. The API performs only bounded reads; all deliberate pauses and approval policies remain unchanged.

| Prerequisite | Required prepared state |
|---|---|
| Source/schema/functions | Reviewed migration chain including the new editorial/readiness migration; combined scanner, canonical reporting, intelligence, Phase-O and membership handlers deployed |
| Strategy scope | All 21 intended release rows at version `1.0.0`, exact symbol coverage, `ELIGIBLE`, publication enabled; any Admin override remains visible |
| Mode flags | `VIP_ARBITRATION_MODE=PUBLISH`; `CONDITIONAL_SIGNALS_ENABLED` not the explicit `FALSE` pause; both DB market switches and `SIGNAL_ENABLE_CRYPTO`/`SIGNAL_ENABLE_FOREX` enabled; full `VIP_CRYPTO_SYMBOL_BUDGET=15` or its source default |
| Scanner scheduling | `scanner_config.schedule_enabled=true`, correctly installed authenticated scanner schedule; leave `scanner_config.is_enabled=false` until the intended final activation |
| Channel mapping | Four distinct saved, enabled, permission-verified `VIP_CRYPTO`, `VIP_FOREX_GOLD`, `FREE`, `ADMIN` rows; `TELEGRAM_BOT_TOKEN` configured |
| Data/configuration | Independent owner analysis feed identified by `MT5_MARKET_DATA_FEED_ID`, `VIP_MARKET_DATA=TRUE`, HTTPS `VIP_FX_CALENDAR_URL`; native Spot and legacy perpetual feeds available. Source freshness, actual calendar completeness and market sessions are checked when running |
| Worker authorization | Existing scheduled request authorization including `SCANNER_CRON_SECRET` or `HASHIBOT_CRON_TOKEN`; reporting/watch/outcomes authorization; `PHASE_O_WORKER_SECRET`; membership `TELEGRAM_WORKER_SECRET` and `TELEGRAM_WEBHOOK_SECRET` |
| Signal/lifecycle schedules | Scanner `*/5 * * * *`; reporting and conditional watch every minute; outcomes `1-59/5 * * * *` |
| Intelligence | Active `hashibot_intelligence_5m` at `4-59/5 * * * *`, scheduled action and valid source evidence |
| Incentives | Active `hashibot_agents_5m` at `3-59/5 * * * *`; prepared Growth role, correct permissions, active campaign, verified Free destination and six current approved guide templates. Other campaigns/recaps keep separate explicit approvals |
| Membership | Active `hashibot_telegram_membership_1m`, correctly registered authenticated webhook and entitlement/identity linking |

Schedules install **paused** in the existing release installer. The readiness API deliberately reports those pauses; it does not turn them on or claim that merely switching the scanner enables editorial, membership and reporting workers. Once the desired independent services have been prepared through Phase 4 Admin controls and later backend setup, `is_enabled` can be the final scanner control. Disabling scanning does not itself revoke already-approved editorial programs or remove the obligation to manage previously published references; those controls remain separately visible.

Configuration readiness is separate from runtime proof. The API explicitly returns `connectedDeliveryProven:false` because this read-only inspection does not perform a send/rehearsal. Before a later connected activation, verify current feed/bar/calendar evidence, authenticated schedule execution, bot rights/webhook, membership fulfillment and canonical Telegram receipts/duplicate-retry behavior. No production numeric channel IDs or live transport results have been invented in this report.

## Verification

**48 focused tests passed**, including:

- Actual migration/state/outbox tests for the 21-ID release, immutable outcomes, cancellation, rollback, receipt gating and post-pause management.
- Native lifecycle recovery, no invented gap results, and source-specific management.
- Shared native/legacy ranking, opposition abstention, capacity, deterministic tie handling and commit ordering.
- Offline arbitration → canonical rendering → acknowledged injected transport coverage for **all 109 approved strategy/instrument cells**. These fixture receipts prove route contracts, not strategy trigger frequency or live Telegram delivery.
- Repeated editorial deferral beyond five scheduling visits without exhausting transport attempts; lost lease and signal misuse rejection.
- Current approval, campaign/role/destination pause, quiet-hours and guide-readiness checks in PGlite.
- Recurring Free invitation freshness, VIP promotion blocking, destination mismatch, safe guide copy and reachable scheduled morning CTA.
- The launch guide requires the published strategy's reference entry, entry deadline and confirmation rules; it does not promise a universal later entry message or equate a chart reference with a broker fill. The neighboring copy assertions were checked for the same obsolete promise.
- The existing connected-demo mock contract cases; their transport is injected and no real provider or Telegram request is made.

The new readiness module passes targeted TypeScript checking. `phase-o-agents`, `phase-o-worker` and `canonical-reporting-worker` bundle successfully with external runtime imports excluded. Test command:

```sh
node --import tsx --test \
  tests/conditionalSignals/launch.test.ts \
  tests/conditionalSignals/intelligenceDelivery.test.ts \
  tests/telegram/signalModeReadiness.test.ts \
  tests/telegram/editorialDeferral.database.test.ts \
  tests/operations/connectedDemoPart2.test.ts \
  tests/vipEngine/integratedRelease.test.ts \
  tests/vipEngine/unifiedArbitration.test.ts \
  tests/vipEngine/nativeLifecycle.test.ts \
  tests/vipEngine/publication.test.ts
```

This audit does not rerun historical performance research or substitute a target signal quota for evidence. The prior desired 4–5+ daily confirmations per channel remains a measurement objective, not a guaranteed output. A valid scan may produce no entry; duplicated watches, intelligence and incentives must not be counted as distinct actionable confirmations.
