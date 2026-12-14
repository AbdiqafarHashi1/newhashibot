# Hourly market analysis and owner-reviewed weekly evidence

## Release scope

The owner approved hourly multi-timeframe GPT analysis, a shared maximum $100 API credit-period allowance, and a downloadable admin review of Signal Mode and every registered execution account. Weekly interpretation is a human review: the owner downloads the evidence, discusses it with ChatGPT, prepares a guidance file, and explicitly activates that guidance for future analysis while new-entry systems are stopped.

Branch: `codex/hourly-ai-owner-reviews-20261214`, [PR #309](https://github.com/AbdiqafarHashi1/newhashibot/pull/309), based on merged main `f647e765ecccf84513d90877d46dd30f5c681c18` / PR #308. The PR records the current merge status and hosted final-head receipts. This is an engineering release. It does not establish a trading edge, a win rate, a fixed number of signals or actual monthly provider consumption. Gold Personal research remains stopped and private.

The existing Supabase project was read during this implementation and still returned `INACTIVE`. No production migrations, service restoration, paid GPT requests, Telegram deliveries, provider orders or billing changes were made. Source integration and hosted verification are separate from the owner-deferred Phase 5 connected setup.

## Hourly analysis and the faster execution loop

The paused source defaults become one original discovery request per hour, at most 24 original requests per Nairobi day. An already-running source retains its approved settings until an owner save. Existing controls can choose a lower frequency; a worker invocation is not automatically a paid request. Missing demand, unavailable data, occupied symbols, repeated evidence, expiry and shared-budget limits can hold it.

The focused universe remains:

| Group | Coverage |
| --- | --- |
| Core crypto | BTC, ETH, SOL, BNB and XRP |
| Rotating crypto | Up to five eligible trend candidates from the approved pool |
| Gold | XAUUSD |
| Forex | EURUSD, GBPUSD, USDJPY, AUDUSD and USDCAD |

Every selected asset acquires genuine completed 5m, 15m, 1h and 4h history. The feed retains the observed provider, source symbol, price basis, candle times and gaps. Four new 15m observations are not substituted for adequate higher-timeframe history. Each trigger frame retains its 32-candle observation; context-only frames retain their last eight candles plus facts calculated from the original 32/50-period histories. The actual source history must support those calculations. A missing or incoherent timeframe holds that asset, allowing other complete assets to continue.

The default executable confirmation frames are 5m and 15m. An owner-enabled 1h frame remains available only when a current consumer profile permits it; 4h is context rather than a newly executable Swing mode. Source/profile permissions still determine which Scalp or Intraday plans are valid. The complete request can contain up to 16 unique symbols and 48 separately identified trigger observations.

The prompt receives the shared profiles and relevant symbol scopes. A plan names only compatible profiles and keeps one immutable entry, invalidation, target, holding and management contract. The account brain independently applies the customer's actual provider, capital, phase, exposure and harvest limits. A successful `NO_OPPORTUNITY` remains a valid response with no replacement request to force a signal.

Conditional confirmation and open-position management keep their existing faster schedules. They do not wait for the next hourly GPT response. A saved five-minute confirmation still requires its specified candle evidence; the watcher does not turn it into an invented one-minute signal. Binance market history and a configured OANDA or MT5 Forex/Gold source remain necessary. The application scheduler, source reader and execution workers are still part of the product.

Sources: [discovery runtime](../../supabase/functions/_shared/ai-opportunity-runtime.ts), [timeframe evidence and compaction](../../supabase/functions/_shared/ai-opportunity-multiframe.ts), [generation contract](../../supabase/functions/_shared/ai-opportunity-generation.ts), [migration](../../supabase/migrations/20261214082340_hourly_multi_timeframe_ai_discovery.sql).

## Payload efficiency and the $100 allowance

The paid request contains each asset's source and context once. Reversible candle rows, relative candle timestamps and exact price ticks reduce repeated field names and digits. A frame retains absolute prices whenever tick conversion cannot reconstruct every original number exactly. Stored canonical evidence, hashes and observation identity remain separate from this wire encoding; the model request does not discard candles or round prices to fit.

The complete 16-asset / 32-trigger / ten-profile fixture is 92,585 bytes, or 101,095 bytes with 8,000 characters of active guidance. A further maximum optional-context fixture includes five mandatory rotating-trend markers and admits ten of nineteen calendar/news records, retaining all nine scheduled-risk records first and explicitly listing the omitted reports/excerpts. That data packet is 109,905 bytes and the complete provider body is 122,945 bytes. Including the gateway's 4,096-byte reservation margin gives 127,041 bytes, below its 131,072-byte bound. These are measured serialization sizes, not live token usage or a provider invoice.

Current scheduled-risk context has priority over optional news prose. Repeated market reports are deduplicated; oversized optional records are omitted whole with their IDs and reasons recorded. Missing or partial calendar coverage must never be called clear. Mandatory market evidence, profiles, guidance and rotating membership are not shortened to make a request fit.

Stable instructions now occupy the first developer message and shared reference data occupies a separate user message before fresh observations. GPT-6.2-Sol requests a 12-hour explicit cache only when the saved cache-write price covers that option. The first write can cost more than an ordinary input; the reservation uses the verified price and actual provider usage settles the ledger. No cache-hit rate is assumed. See the [official prompt-caching documentation](https://developers.openai.com/api/docs/guides/prompt-caching).

The application's verified credit-period ceiling cannot exceed $100. The saved allocation is:

| Task | Base allocation with a $100 allowance |
| --- | ---: |
| Original discovery and candidate arbitration | $70 |
| News research | $10 |
| Channel commentary | $10 |
| One shared reserve | $10 |

The percentages scale down with a smaller confirmed allowance. A task may use the remaining shared reserve; it cannot consume another task's base allocation. Reserve usage is already included in task spending and is not counted twice. The existing daily limit, remaining-days pacing, token limits, role approval, price expiry and provider permission checks all continue to apply.

Reservations are checked before spending, including increases that add web-search capacity to an initial text reservation. The database records unexpected actual charges even if they exceed the reservation, then pauses future generation. It must never hide an incurred provider bill to make the display appear within a cap. Provider balance and other applications sharing the API organization remain outside this application's meter. Enter the actual available grant and expiry; the application neither claims a grant nor buys credits automatically.

The hourly original source is not the only possible request: enabled hybrid reviews, bounded news and editorial calls share the same allowance. Their existing separate request and delivery policies remain in effect. When a budget or source prerequisite is unavailable, new AI work stops with a recorded reason while existing trade management remains available.

Sources: [gateway](../../supabase/functions/_shared/ai-generation.ts), [budget migration](../../supabase/migrations/20261214082338_hourly_ai_budget_and_retention.sql), [admin allowance controls](../../src/components/operations/ProfessionalSignalProgram.tsx).

## Admin weekly export

Open **Signals & Scanner → Weekly evidence & guidance**, at `/admin/operator/signals?tab=review`. Telegram Hub links to this workspace. The default period is the previous complete Monday–Sunday week in Africa/Nairobi. A custom completed period can cover up to 31 days.

Preparing an export creates an immutable database snapshot. Every section is captured by one source-reading statement, then retrieved in ordinal pages of at most 500 rows. Trading tables are not locked for reporting. The browser verifies each section's declared counts, aggregate row count, cursor continuity and account coverage before making a complete download available. A failed, inconsistent or missing page is an error; it does not silently become a smaller report.

The ZIP contains full CSV ledgers, original JSON, a coverage manifest, a printable HTML summary and Markdown/JSON review templates. Open the HTML summary and use Print / Save as PDF when a PDF is useful. Raw financial rows remain in CSV/JSON for analysis. This release imports reviewed Markdown, TXT or JSON guidance; it does not claim to extract text from arbitrary uploaded PDFs.

| Dataset | What it contains |
| --- | --- |
| Registered accounts | Every registered execution account, including paused, disconnected and zero-record accounts |
| Signals | Signals with confirmed channel delivery during the selected period |
| Delivery receipts | Canonical and legacy channel receipts, with sent, failed and uncertain states |
| Signal events | Source lifecycle and known reference outcomes for the sent cohort through snapshot time |
| Executions | Account-specific native execution truth, signal links and unresolved states |
| Orders and commands | Account orders and MT5 commands, with linkage and command-versus-fill labels |
| Provider outcomes | Verified closed provider net results, separately marked when closed in the selected period |
| Provider events | Retained fills, fees, cash events, MT5 deals, snapshots and management observations |
| Account coverage | Evidence counts and explicit complete, partial or unknown history for each account |
| Legacy records | Historical or unlinked records without invented account or fill certainty |

The signal cohort includes all its known later outcomes as of the export, even when a signal sent late in the week closes afterward. New confirmed deliveries retain an immutable first-confirmation timestamp, so an idempotent retry cannot move them to another reporting week. Existing records without a reliable historical send timestamp disclose their possible-send interval and timing uncertainty. A weekly count must respect that distinction.

Execution evidence covers the selected period and unresolved positions carried into it; a newly opened trade after period end is not silently added. Private AI execution projections resolve to the actual opportunity and include its safe source-plan terms even when the opportunity was never sent to a channel. Historical snapshots and repeated native observations are labelled as potentially overlapping. Do not sum source-signal R, provider net outcomes and raw cash/fill records together.

Signal reference results describe the source-price path. Customer realized results use actual provider evidence. Missing fills or missing fee breakdowns remain unknown, not zero and not simulated. Demo/live environments, provider identifiers and account linkage are retained. Secret-bearing arbitrary provider payloads are excluded with explicit field allowlists, including nested records. The CSV writer protects cells from spreadsheet-formula execution.

Export copies expire after 24 hours and are removed in bounded batches by the existing resource cleanup. This does not erase original signals, provider ledgers, guidance versions or the API spend meter. A fully downloaded local ZIP remains an ordinary historical file with its original capture time. Operational cleanup is still a Phase 5 scheduling check; no live cron was enabled here.

Sources: [admin workspace](../../src/components/operations/OwnerWeeklyReview.tsx), [export client](../../src/lib/ownerWeeklyReview.ts), [server actions](../../supabase/functions/_shared/owner-weekly-review.ts), [snapshot and guidance migration](../../supabase/migrations/20261214082450_owner_weekly_exports_and_guidance.sql).

## Reviewed guidance workflow

1. Download the complete weekly ZIP and bring it to ChatGPT for analysis. Separate delivered source outcomes from actual account results, and assess account/mode coverage before calculating performance.
2. Prepare a short `.md`, `.txt` or `.json` review containing findings, uncertainties and proposed guidance. Use the supplied template, selected profile IDs and the completed source period.
3. Import it into the admin screen. Import and editing remain local until **Save draft**. The content limit is 8,000 characters; drafts can be prepared while systems are running.
4. Pause original discovery, legacy scanning and AI entry brains, and let pending entry/review work settle. Existing observed positions can continue their recorded protection and closing work.
5. Activate the selected version. The database repeats actual administrator, expected-revision, profile-scope and paused-state checks atomically; the UI reads back the saved state. Activation never restarts the bot.
6. Resume the intended systems. Future original-discovery requests and required hybrid Signal Mode reviews receive the active advice and its revision/hash. Previously created plans keep their original terms. The same paused workflow supports restoration of a prior version or pausing guidance entirely.

This is persisted prompt context, not model training or automatic strategy rewriting. Advice is a bounded user-data reference below fixed trading instructions. It cannot become current market evidence, alter risk limits, manufacture an opportunity, override a provider restriction or change an existing trade. Saving a draft does not affect active requests. Missing or changed runtime guidance cannot silently authorize a candidate.

The permission boundary uses the application's existing administrator role. It does not introduce a separate owner-only role while granting ordinary administrators equivalent access. Customers cannot read the full export or change shared guidance. Version history is retained; the interface displays the latest 50 versions and also exposes the active version if it is older.

## Verification and continuation

Focused checks exercise actual additive SQL over its real predecessors, complete exports above REST's usual row limits, source/plan/guidance revision authority, strict payload parsing, reversible evidence encoding, maximum packet size, budget allocation/reservation increases, browser failure states and immutable existing trade contracts. Model and provider transports in these tests are controlled fixtures. No live token consumption, paid search, real customer fills or performance improvement is claimed.

Local release verification passed:

- `npm run test:ai-execution`: **356/356** policy, runtime, provider and actual SQL tests, including all three new migrations installed together.
- `npm run test:signal-mode`: **126/126**, including current reviewed guidance and preserved native signal contracts.
- Readiness, Signal workspace and complete export helpers: **28/28**, including the nine new client export/guidance tests.
- Shared generation and bounded web-news requests: **15/15** focused tests. The separate combined run also included the nine export helpers already counted above.
- Strict AI and frontend TypeScript, edited frontend ESLint, the production build and all **40 Edge bundles** passed. Existing chunk-size notices remain unchanged.
- Actual SQL reporting fixtures include **1,005 registered accounts**; the client ZIP/browser fixtures use **2,001 execution rows**. These prove complete traversal, not a history of real customer trading.

The local Chromium executable is unavailable. The standard hosted desktop/phone gate executes the browser tests; their discovery alone is not presented as a browser pass.

The final source PR records local counts and hosted exact-head AI, SaaS, desktop/phone and native PostgreSQL 15/17 receipts. Required gates must pass before merge. Continue with [Phase 5 connected setup](PHASE5-CONNECTED-SETUP.md) after source integration: restore the existing project, compare migration history, apply these three migrations in timestamp order, deploy matching functions/frontend, verify current source and allowance dates, confirm cleanup/schedules and collect genuine connected receipts.

Do not restart Gold Personal research, repeat unchanged economic sweeps or treat this engineering evidence as a claim that every hourly scan finds a trade.
