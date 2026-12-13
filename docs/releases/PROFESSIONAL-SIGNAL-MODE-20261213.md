# Professional Signal Mode — 13 December 2026

This release implements the owner's professional Signal Mode program. Production proof begins after restoring the existing Supabase project; source code, fixtures and a frontend deployment are not connected-service receipts.

## Delivered design

| Area | Behaviour |
|---|---|
| Genuine AI analysis | OpenAI Responses adapter; GPT-6.2 Sol for substantive analysis, GPT-6 Luna for routine generation. The configured model and actual response model are recorded. |
| Evidence | Current recorded candles, source-attributed feeds, available news and calendar evidence. Claims carry source references and quantitative claims must use admitted facts. Source scope is explicit; a headline is never represented as a fully read article. |
| Failure | Missing/expired evidence, missing credentials, exhausted allowance, malformed output, refused calls and unsupported claims produce held analysis. Fixed market templates cannot impersonate successful AI generation. |
| Paid usage | Service-only atomic reservations before the request; tokens, model, response/request identifiers, latency and conservative USD estimates. Uncertain provider calls retain their reservation. No automatic model/provider fallback or unlimited retries. |
| Education | Fourteen reusable lessons about loss budgets, drawdowns, margin, correlation, watches, chasing, invalidation, TP1, news, revenge trading, waiting, journaling, strategy-specific management and confidence. |
| Optional publishing | One approved program for all Free/VIP optional content; maximum four optional publications per VIP room/day and three Free/day. At most one Free invitation, no VIP sales posts. |
| Visuals | Deterministic PNGs from immutable signal/lifecycle evidence, with exact original-room receipts, independent media state and text priority. They do not invent customer fills or cash outcomes. |
| Admin | Telegram Hub → Content & destinations contains program approval/pause, credit-period cost controls, model selection, lessons and media controls. The 24-hour review includes exact channel aggregates and transport timing. |

Signal admission, strategy choice, execution permission, risk rules and original targets remain authoritative. Editorial AI does not create a replacement trading engine. A strategy with a trailing exit does not acquire an invented second target.

## Professional calendar

All times below are Africa/Nairobi (UTC+3).

| Time | VIP program | Free program |
|---|---|---|
| 08:00 | Current market brief for each eligible market | One market selection; alternates market by date |
| 12:00 | Material news/asset interpretation when evidence supports it | No additional scheduled post |
| 16:00 | One reviewed risk lesson | The lesson with one restrained, accurate VIP invitation |
| 20:00 | Market wrap and next conditions to watch | Opposite market to the morning selection |

Slots are opportunities rather than publication quotas. Generation windows last 30 minutes. Required signals and lifecycle events retain priority; a continuous run of trade events can cause optional content to expire. The reviewer should see that reason instead of treating a missing optional post as an unexplained delivery loss.

The shared canonical queue retains its 2–12-minute jitter, minimum two-hour editorial separation and 30-minute separation after trade events. Optional content is not sent overnight (22:00–07:00). Stale time-sensitive editions expire instead of catching up the following morning. The old four-hour Free guide is disabled and its guide approvals revoked when the new program is approved. Its enable action is retired at both the API and database boundaries; preview and pause remain available. A request admitted before the new program is enabled cannot recreate the old schedule. Unrelated campaigns keep their own permissions, but all optional channel publication shares the daily allowance.

The program starts disabled and is approved by an authenticated administrator for a bounded 30-day period. Enabling requires the three distinct, verified subscriber destinations. Installing the migration alone does not activate scanning, content, media or a schedule.

## Allowance and the owner's Pro benefit

The owner's screenshots show a Pro 100 offer with **$87 available for the remaining current credit period**, and **$100 offered for the next period beginning 9 January 2027**. An offer is not proof the grant has been issued. Confirm the receiving API organization, actual grant balance and exact expiry after claiming.

The agreed initial allocation is **up to $75 for the confirmed credit period**, with **up to $5 on a busy day**, leaving $12 of the displayed grant outside HashiBot's allocation. These are ceilings, not usage targets. The remaining organization balance can also be consumed by other apps. HashiBot's application ledger cannot prevent another application from spending shared credits.

The application reserves a conservative request ceiling before dispatch, locks the budget/role/campaign scope, and rejects concurrent duplicate identities. Failed or uncertain calls do not disappear from the allowance. The paid model request is bounded in size, output, timeout and service tier. Unknown or expired model pricing blocks dispatch until reviewed.

Initial proposed fields in the admin form:

| Field | Proposed value |
|---|---|
| Daily USD ceiling | $5 |
| Credit-period USD ceiling | $75 |
| Daily token ceiling | 800,000 |
| Credit-period token ceiling | 10,000,000 |
| Credit period start/end | Actual API grant dates; no invented renewal date |
| Generation | Disabled until credentials, credits, roles and period are confirmed |

Cost and token limits both apply; reaching either pauses new AI generation. Required price updates remain independent of GPT. Reusable lessons and deterministic PNGs consume no GPT tokens. This release's paid adapter is text analysis/generation; automatic paid image illustration and unrestricted web-search tools are not enabled. The initial images are precise source-backed cards. Optional generative artwork can be added under its own verified tool-pricing reservation if it adds value after the pilot.

OpenAI currently documents Pro API-credit activation separately from the subscription itself. Claiming the benefit affects Codex through the linked organization's API keys; it does not remove subscription-based Codex access or ordinary API use. This build session does not require Codex access through HashiBot's organization key. Promotional grants expire rather than roll over. Leave API auto-recharge off if the owner wants credit-only operation, and check purchased balances and other applications separately.

## Secure GPT setup after the grant is claimed

1. Use the intended API organization and create a dedicated HashiBot project. Confirm the grant in the organization's API billing page. A payment screenshot or ChatGPT plan label alone is not the balance check.
2. Create the appropriate project API credential and place it in the restored Supabase project's **server secrets** as `OPENAI_API_KEY`. Never put it in a `VITE_` variable, source code, a browser form or chat. Do not reuse the Supabase service key as an OpenAI credential.
3. Deploy all matching migrations and Edge Functions before using the new controls. Inspect existing provider and model rows rather than overwriting intentional historical configuration blindly.
4. In Content & destinations, select OpenAI, routine model `gpt-6-luna` and analysis model `gpt-6.2-sol`. Prepare the Content & Proof role with `MARKET_CONTEXT` and its own positive token allowance. The global credit-period ceiling is an additional limit.
5. Enter actual credit start/expiry and the reviewed $5/$75 ceilings. Confirm any other API consumers before enabling the budget. Existing data and secret presence are not a successful model request.
6. Run one bounded current-evidence generation. Check actual provider/model, response ID, source IDs, timestamps, structured output, usage and the reserved/settled ledger. Review the generated analysis before enabling the automatic program.
7. Run failure checks: missing/stale evidence, insufficient allowance, duplicate request identity and malformed source content. No paid model fallback or unsupported subscriber analysis should appear.

## Media and professional channel appearance

The primary message remains readable without an image. Optional cards are queued only after confirmed text delivery. The image worker drains a small bounded batch and requires an acknowledged parent/reference in the same actual numeric Telegram room. Stored source and rendered artifact hashes make the image traceable.

Cards label the instrument, recorded event and reference time. Price observations are distinct from broker execution. Stop and unresolved states are retained alongside favourable milestones. Free visuals use a separate restricted projection; private levels must not be present in the rendered image or its payload. An uncertain Telegram media submission requires reconciliation rather than a blind duplicate send.

Review the PNG examples on a phone before enabling `set_subscriber_media_enabled`. Enable applies to future eligible events. Do not replay the entire historical signal book into the channels. Pinned welcome/how-to-read guidance is available in the admin content panel for channel setup.

## First connected observation

The 24-hour review clock starts after restored backend health, authentication, payments, Telegram mapping/permissions, feeds and the bounded AI call have passed. It does not start when the invoice is paid.

Record at least:

- A normal customer's confirmed signup, canonical paid term, Telegram identity, separate membership in both VIP rooms, website signal access and actual Telegram message IDs.
- One controlled transport rehearsal clearly labelled TEST; separately, the first genuine admitted market setup and its subsequent real lifecycle observation.
- Free's selected publications and price-safe previews; wrong-room, expired-member and duplicate-event denials.
- Actual AI evidence, response/model identifiers, source scope, timestamps, failures and conservative usage against the grant.
- Actual channel event counts, optional posts, pending/held/failed states and transport timing. Do not call watches, education or news additional trading signals.
- Text and image receipts, same-room parent references, correct status, no private-data leakage or invented customer returns.
- Database, Edge Function and provider usage, plus tester feedback on clarity and volume.

The new aggregate review computes queue-to-first-Telegram-receipt latency for non-editorial events and counts parts in delivered/retry/dead/uncertain states. It reports p95 only with at least 20 samples. This does not measure source observation latency, human readership, profitability or optimal posting frequency; those require their own connected evidence. Include an open Forex/Gold session in the pilot.

## Release boundary and remaining setup

The migration/Edge deployment and real API, feed, SMTP and Telegram checks remain Phase 5 connected work. All switches start paused. Existing users, subscriptions, providers, channel IDs and historical signal records must be reconciled in the existing project rather than reset.

Follow [the complete Phase 5 setup runbook](PHASE5-CONNECTED-SETUP.md) for authentication, manual payment **0748895225**, Daraja preparation, membership and the separate demo-execution rehearsal. This release makes no new trading-performance claim and sends no live trade order.

## Source documentation checked

- [OpenAI Pro API credit benefit](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)
- [API credit activation guide](https://developers.openai.com/api/docs/guides/chatgpt-api-credits)
- [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol), [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna)
- [Telegram Bot API](https://core.telegram.org/bots/api)
- [Supabase function limits](https://supabase.com/docs/guides/functions/limits), [Supabase changelog](https://supabase.com/changelog.md)
- [CFTC forex risk education](https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/CustomerAdvisory_MustKnowForex.html)

Validation evidence is recorded in the pull request and its required CI runs. Fixture-based model and Telegram responses are labelled as such and cannot be substituted for activated production receipts.
