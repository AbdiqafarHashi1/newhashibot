# Signal Mode intelligence and assisted onboarding

Owner direction: **13 December 2026, Africa/Nairobi**. This extends the Professional Signal Mode release, keeps Phase 4 as the product/admin work, and leaves restored-production setup and proof in Phase 5.

## The product decision

Use OpenAI for market interpretation, comparison of qualified opportunities, clear explanations and research suggestions. Use exact data and ordinary rendering for milestone pictures. Do not spend an image-generation request on every signal or every outcome.

The scanner remains responsible for strategy admission and the original entry, protective stop, target/trailing plan and risk checks. The new reviewer compares candidates the scanner has actually produced. It cannot create a trade, change a price or rewrite a strategy. GPT commentary is for Telegram; customer website pages retain access, subscription, signal history and execution controls. Admin can inspect private review evidence.

The owner’s screenshot shows that the Personal API organization is linked and that the grant is processing. It does not establish the usable balance. The displayed first grant was $87; verify that amount, expiry and other organization usage in API billing before enabling any paid request.

## What changes in this release

### Bounded scanner review

The native and legacy VIP proposals are collected before selection in `coordinateVipBatches`. A single asynchronous review hook receives a bounded immutable candidate batch. Evidence includes candidate IDs, source strategy/timeframe, available closed candles, calculated context and original plan terms. Admitted news context is separate from model interpretation; absent news remains absent.

The reviewer returns a schema-constrained candidate ordering with evidence references, uncertainties, conflicts and research suggestions. The application verifies the candidate set and allowed rank shift and then runs the existing arbitration checks. It does not trust a model-provided price or accept a new candidate ID.

| Mode | Behavior |
|---|---|
| OFF | Default. No scanner-review API request; existing selection continues. |
| SHADOW | Record baseline and proposed choices while retaining baseline publication. Recommended first connected trial. |
| RERANK | Apply a valid ordering within the allowed movement, then apply existing opposing-direction, one-symbol and capacity rules. Explicitly configured by Admin. |

The policy defaults to 12 candidates, rank movement of at most two positions, 24 review requests per Nairobi day, at least 300 seconds between new requests, an eight-second model timeout and 2,400 maximum output tokens including reasoning. The Admin UI uses optimistic version checks and a dated approval; its default approval is seven days. The shared API dollar/token allowance still applies.

The batch identity includes the candidate facts, source context and policy version rather than the polling/run timestamp. An unchanged admissible batch reuses its recorded review. Claims, minimum intervals and daily limits are serialized in SQL, so concurrent scanners cannot each purchase the same review. Expired approvals, invalid responses, missing credentials, timeouts or exhausted budgets retain the baseline choice and an explicit status. Model calls are not retried blindly.

This hook is limited to VIP Signal Mode selection. It does not enable AI control of Personal/Prop execution, alter account permissions or modify the owner’s selected strategy lineup. Review prose is stored in administrator-only records and is not appended to customer-visible signal reasons.

### TP1-only visual delivery

Only a genuine, explicitly named first-target milestone on the original plan is eligible for an image. A second target is not mandatory if the original plan really named its single target TP1. Internally mapped full exits, native ROI exits, target-free trailing exits and collapsed full-target plans are not treated as first-target celebrations.

The restriction is enforced in projection/rendering, enqueue, claim and send preparation, not only through an Admin checkbox. Pending non-TP1 media is suppressed without rewriting historical delivery receipts. The older editorial attachment path is also text-only for Telegram: its job creation, approval and transport cannot send a recap/chart attachment around the TP1 rule. Private manual-export artifacts remain available. Duplicate source events cannot create a second image for the same signal and destination.

| Event | Subscriber presentation |
|---|---|
| Original signal / conditional setup | Clear text plan with the strategy’s actual terms. |
| Verified eligible TP1 | Existing text follow-up, then an optional branded PNG tied to the same signal and room. |
| TP2 / stop / expiry / cancellation / trailing or full strategy exit | Text update; no milestone image. |
| Free TP1 preview | Eligible only for the same genuinely published Free preview; private trade prices remain hidden. |
| Day or week review | Complete cohort and unresolved states; a TP1 highlight is not counted as a final profit statement. |

PNG cards use the existing deterministic renderer with bundled type assets. They consume **no GPT image tokens**. Compute, storage and transfer still consume hosting resources. A hypothetical 20 qualifying signals in a day does not purchase 20 images from OpenAI; only those that later produce eligible TP1 milestones can create cards.

### Manual payment and assisted account creation

The corrected current number is **0748895235**, both M-Pesa Send Money and WhatsApp (**254748895235** for the link). Active configuration is changed by an additive migration. Historical receipt snapshots keep the recipient recorded when they were created.

Customers select a plan, confirm its current amount, then send the transaction reference, name, email and Telegram contact in an editable WhatsApp message. Opening the link does not send a message, verify money or create access. The signed-in canonical receipt flow remains available.

Admin can invite a customer to their own email when they need registration assistance. The new `admin-customer-invite` entrypoint authenticates the operator and verifies the administrator role. It uses the exact configured production callback, records its request safely and avoids blind resend after uncertain provider outcomes. It does not accept a caller-selected callback, set a customer password, autoconfirm an email or grant an admin role. The customer accepts the genuine invitation and sets their password.

WhatsApp payment intake creates a pending claim bound to a confirmed customer account. The owner still verifies the received transfer against the actual statement before canonical approval. Manual provenance remains explicit and does not impersonate Daraja. The existing automatic payment adapters are preserved for later credential setup. Free access remains payment-free.

### Public and Admin experience

Home, VIP, Free, AI Signals, Signal Mode, pricing, FAQ and shared branding now describe AI market intelligence, systematic plans and practical risk education. Old unsupported “live now,” instant-delivery and high-probability copy on touched public surfaces is removed. The two older signal pages share a consistent service explanation and clearly labelled illustrative briefing rather than fabricated live evidence or performance scores.

Telegram Hub → Content adds the scanner review policy and baseline/AI/final selection records. Existing program, allowance and education controls remain. Its media setting now clearly says TP1-only. An unavailable backend never appears as an enabled service.

## What AI can realistically contribute

Vision-capable models can analyze candle screenshots. For this product, supplying the original OHLC candles, indicators, timestamps and strategy rules gives a more precise foundation than asking a model to guess chart pixels. A chart can accompany that evidence when useful. The model can describe trend/range conditions, compare competing ideas, identify contradictions and propose a testable change.

Supplying strategies in a prompt is not permanent learning. Each review must receive or retrieve the relevant rules and current evidence. A later research process can examine complete losing and winning cohorts, propose modifications, and test those modifications on held-out chronological data with costs and execution constraints. It must not claim an improvement from a convincing explanation or a short favorable run.

The current reviewer can generate private research suggestions. This release does not automatically rewrite or retune every execution strategy. Live selection comparisons, strategy evaluation and any eventual production change are separate observable steps.

The same distinction applies to news. The Responses model does not automatically know live headlines because an application includes a URL. The existing article-evidence adapter supplies admitted source content. OpenAI’s hosted web-search tool could support a later retrieval fallback, but it must be explicitly implemented, bounded, attributed and accounted for. It is not enabled in this release.

## Allowance and channel pacing

The proposal remains **$75 maximum per verified credit period**, with a **$5 maximum busy day**, both subject to the actual remaining credit balance and any shared organization usage. This is a ceiling, not a target to spend. No billing recharge is enabled here. Cached/reused reviews and static reviewed lessons reduce repetitive requests.

At the verified Standard short-context `gpt-6.2-sol` rates of $2 per million input and $10 per million output tokens, a hypothetical call using 6,000 input and 2,000 total output tokens costs $0.032 before any separate cache-write/tool charges. Twenty such calls per day over 30 days would cost $19.20; thirty per day would cost $28.80. These are arithmetic examples, not measured HashiBot bills. Larger evidence, reasoning output, different processing tiers and future retrieval tools change the total. Actual usage receipts and pre-call reservations govern operation.

Signals and necessary follow-ups have priority. The professional content schedule remains 08:00 market brief, 12:00 relevant news/asset analysis, 16:00 one risk lesson, 20:00 wrap/next watch in Nairobi. VIP has at most four optional posts per day per configured room; Free has at most three. Slots can be skipped when evidence is missing or stale. A quiet or losing day is not a reason to manufacture a setup or publish extra sales pressure.

A 24-hour trial measures message count, spacing, user readability, delivery receipts, latency and resource use. It does not prove strategy improvement. Review full outcomes over a longer, representative period before judging whether AI ordering improves results.

## Connected setup and proof still required

Use [the Phase 5 runbook](PHASE5-CONNECTED-SETUP.md). Restore the existing Supabase project rather than replacing its users, channel IDs or provider records. Quiesce old schedules, reconcile migration/function history and deploy the exact reviewed backend.

Required owner inputs are the actual API grant/expiry and secure server key; owner and test-customer email access; control of the existing Telegram bot and intended rooms; confirmed M-Pesa recipient name; an eligible Forex/Gold analysis feed; and, later, the first exact demo execution account plus Daraja/Till credentials. Recover existing non-secret IDs from the project before asking the owner to provide them again.

Check the bot with `getMe` and `getWebhookInfo` before replacing it. A broken token or webhook does not prove the bot itself expired. Recover/rotate through BotFather if possible. Verify numeric room identities, bot posting/invitation permissions, secure customer identity linking and both VIP admissions.

Controlled local tests and the deployed public frontend do not prove production signup, received payment, Telegram membership, a live AI response or actual delivery. Keep those rows pending until there are connected receipts. No paid API requests, real trades or customer messages are performed by this code release.

## References

- [OpenAI GPT-6.2 Sol model, supported modalities and prices](https://developers.openai.com/api/docs/models/gpt-6.2-sol)
- [OpenAI image and vision guide](https://developers.openai.com/api/docs/guides/images-vision)
- [OpenAI structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [OpenAI web search tool](https://developers.openai.com/api/docs/guides/tools-web-search)
- [OpenAI API credit benefit, grant and expiry rules](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)
- [Telegram bot features and token management](https://core.telegram.org/bots/features)
- [Telegram Bot API](https://core.telegram.org/bots/api)

## Verification

Focused checks for this candidate:

- Scanner reviewer/runtime, unchanged arbitration and shared adapter: 33 tests passed.
- Scanner SQL and existing allowance SQL: 17 tests passed.
- Native reference/lifecycle and existing signal semantics: 16 tests passed.
- Payment/assisted intake SQL: 8 tests passed; invitation/helper boundary checks: 5 passed.
- Legacy editorial-channel guard: 3 tests passed; unsupported destinations fail closed and Telegram artifacts cannot bypass the TP1 route.
- TP1 media: 33 tests passed across runtime/rendering, real SQL and text-delivery regressions. The 17 renderer/runtime cases were rerun after the public-reference/footer cleanup.
- Frontend type checking, scoped lint, web build, strict affected Edge module checks, 40 Edge dependency bundles and the activation source inventory passed locally.
- The local browser attempt could not launch because the installed Chromium launcher has no browser binary. Desktop/phone behavior must pass the repository’s required CI browser job; this local environment failure is not a product-test pass.

The pull request’s required SaaS and native PostgreSQL migration checks are the merge gate. Connected production signup, payment, email, AI response, Telegram admission and live-market delivery remain pending Supabase restoration. No strategy-performance improvement is established by these engineering checks.
