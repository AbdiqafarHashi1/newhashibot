# Focused GPT coverage and paused profile editing

Date: 14 December 2026, Africa/Nairobi. Branch: `codex/coverage-paused-profile-editing-20261214`. Base: merged main `b23bb4fafaf4b919a246565cee2901c935a644a5` from [PR #307](https://github.com/AbdiqafarHashi1/newhashibot/pull/307).

Source release and authoritative hosted receipts: [PR #308](https://github.com/AbdiqafarHashi1/newhashibot/pull/308).

## Outcome and scope

The owner requested a smaller focused universe, broad shared GPT analysis at a sensible cadence, neutral opportunity selection and a simple profile editor available while the brains are off. This release implements those operating rules. The initial defaults are engineering choices; no paid model experiment, market-performance study, winning-signal frequency or empirically optimal cadence is claimed.

Gold Personal EA research remains stopped and private. Supabase was last verified `INACTIVE`; this source release does not restore it, enable a scanner, submit trades, send Telegram messages or apply remote migrations. Deployment and connected receipts follow the existing Phase 5 sequence.

## Focused universe

| Group | New discovery focus |
|---|---|
| Core crypto | BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT, XRPUSDT |
| Rotating crypto | Up to five eligible trend candidates from the owner-approved crypto pool |
| Gold | XAUUSD |
| Forex | EURUSD, GBPUSD, USDJPY, AUDUSD, USDCAD |

The existing crypto pool contains fifteen assets: the five core coins plus DOGE, ADA, AVAX, LINK, DOT, LTC, BCH, TRX, NEAR and PEPE. This is an approved pool, not a claim to search every listed token or always identify the five best trades in the market. Newly approved crypto roster entries can compete for the same five slots. Nonfocused Forex/Silver symbols remain addressable for original-plan management but are not new-discovery candidates.

The runtime first reads actual consumer demand. It acquires market observations for the eligible approved pool, excluding occupied published symbols. It does not pay GPT to inspect the unselected pool. Available core coins and the six focus Forex/Gold symbols have fixed slots. Up to five other crypto assets receive rotating slots based on observed data:

- At least USDT 10 million of genuine closed-candle quote volume over the preceding complete 24-hour window.
- Consecutive evidence and observed close/20-period/50-period mean alignment in one direction.
- A deterministic ranking using recent directional efficiency, mean separation relative to observed ATR and liquidity, with stable tie-breaking.

This screen allocates model attention; it is not trade approval or a return estimate. GPT receives the selected candles and explicit rotating-candidate markers. It must independently evaluate a clear trend and eligible setup. A rotating-symbol plan opposing its observed direction is rejected by the parser and database. Fewer than five qualifying trend candidates means fewer slots; no coin or trade is invented to fill a quota.

The spot feed derives quote volume from the exchange's native quote-volume field. Missing or incomplete quote volume is not replaced with close times base volume. Current feed identity, price basis and historical plan tracking remain unchanged.

Sources: [universe selection](../../supabase/functions/_shared/ai-opportunity-universe.ts), [feed acquisition](../../supabase/functions/_shared/ai-opportunity-feed.ts), [discovery runtime](../../supabase/functions/_shared/ai-opportunity-runtime.ts).

## Cadence and usage

The paused-installation defaults are sixteen symbols per GPT review, a fifteen-minute minimum interval, one selected 15m observation per symbol, ninety-six original discovery requests per Nairobi day and at most four plans in a response. Four is a maximum, never a minimum. The allowed control bounds are sixteen symbols, six plans and 192 original discovery requests/day.

| Configuration | Theoretical original requests per full day | Maximum symbol reviews per day |
|---|---:|---:|
| Sixteen symbols every fifteen minutes | 96 | 1,536 |
| Sixteen symbols every thirty minutes | 48 | 768 |
| Six symbols every fifteen minutes | 96 | 576 |

These are arithmetic coverage ceilings before shared budget, availability, occupied symbols and deduplication. They are not signal counts, independent opportunities, dollar estimates or a promise that every scheduled worker will make a paid request. Hybrid strategy reviews and editorial work retain their own policies and share the overall paid allowance.

The complete focused list normally enters one shared request. Lowering the symbol cap rotates the focus across passes, with the markets interleaved for coverage over a complete cycle. It does not guarantee both markets in every small batch. Existing shared cost/token reservations and remaining-period pacing can hold a request before any paid call. No extra per-customer discovery request is introduced.

Only enabled, profile-compatible source timeframes are eligible. When several are enabled, the runtime prefers 15m, then 5m, then 1h. A five-minute holding cap cannot use a fifteen-minute observation; the owner must also enable a compatible source frame before restarting. Timeframes are never silently added to the approved source policy.

Completed candle evidence already reviewed is not requested again merely because a batch, profile, cadence or source policy changed. Mixed batches retain only new observations and their corresponding trend markers. Saved-condition monitoring and actual account protection remain separate from the paid discovery interval.

## Neutral opportunity decisions and mode compatibility

The original discovery prompt is now `ai-opportunity-discovery/v3`. It treats an evidence-supported conditional plan and `NO_OPPORTUNITY` as equally valid. Its decision policy has no default trade/rejection decision; missing or contradictory evidence still requires abstention. The prompt does not impose an extra A+ grade, invented confidence score, trade quota or obligation to serve each profile.

Numeric entry-quality and actual account checks remain explicit. A model cannot stretch targets or tighten stops merely to pass the criteria. Zero plans is a successful completed result and does not cause a retry to obtain a trade.

Each request carries the actual saved catalog revision, the relevant standard profiles and consumer symbol scopes. Each generated plan names the compatible profiles. A single immutable plan may serve several compatible modes. Incompatible modes are omitted rather than receiving a rewritten scalp/intraday/management contract. Account brains independently enforce actual size, exposure, capital, provider capability, phase restrictions and harvest objectives.

Signal Mode keeps its approved hybrid strategy lane. Its candidates, GPT review, current-catalog checks, final coordinator and SQL publication authority now resolve the saved catalog. Existing native strategy management is not rewritten to fit an edited profile. If the catalog changes while a review is in flight, the stale review cannot authorize new publication.

Sources: [generation prompt and contract](../../supabase/functions/_shared/ai-opportunity-generation.ts), [dynamic catalog parser](../../supabase/functions/_shared/ai-consumer-catalog.ts), [consumer demand](../../supabase/functions/_shared/ai-consumer-demand.ts), [hybrid review](../../supabase/functions/_shared/scanner-ai-review-runtime.ts), [account admission](../../supabase/functions/_shared/ai-execution-admission.ts).

## Simple profile editing while stopped

The editor uses the existing God Mode administrator authority. Customers cannot change shared profiles. The application does not currently define a separate ongoing owner role: an additional administrator would share this authority. The synthetic system-account owner ID is deliberately not treated as a human login or a global settings permission.

The owner/admin can edit one mode/market profile at a time:

- Enable or disable Scalp and Intraday, retaining at least one.
- Set Scalp maximum holding to 5–240 minutes and Intraday to 15–1,440 minutes, in five-minute steps.
- Prefer a full target or a half exit at TP1 followed by a protected runner. Preference does not require an unsuitable management choice or rewrite native strategy exits.

Identity text, market/mode, quality gates and account money/risk settings are not free-form profile edits. The existing ten profiles share one catalog revision. Saving a changed profile increments that revision across the catalog and records a compact immutable change history. A no-change save does not increment it.

Saving requires original discovery OFF, legacy scanning disabled and every relevant AI entry brain paused/stopped. Pending source/review claims, queued or uncertain entry authorization, native submissions, reservations and unresolved entry work must settle first. Unrelated news/editorial controls do not need to be disabled. Already-observed open positions and their protection/close commands do not block editing.

The backend repeats actor, supported-value, expected-revision and paused-state checks within the save transaction. Atomic catalog/queue checks prevent a stale browser from bypassing those requirements. Source claims and hybrid review claims use current-catalog authority. Account evidence hashes include the saved catalog, so a previously loaded admission snapshot cannot silently survive an edit.

The UI reads the saved revision back after a save. It does not restart any source or account. Once the owner restarts them, future GPT briefs and new-entry checks use the same saved revision. Existing positions retain their immutable management; superseded unentered plans cannot use old revision authority to open a new trade.

Sources: [profile editor](../../src/components/operations/AiConsumerProfileEditor.tsx), [admin action](../../supabase/functions/_shared/ai-opportunity-admin.ts), [additive migration](../../supabase/migrations/20261214064013_ai_coverage_paused_profile_editing.sql).

## Verification and release receipts

The focused runtime test uses actual discovery/input/response parsing with controlled market and model transports. It verifies one request receives all five core crypto assets, five observed trend candidates and all six Forex/Gold instruments, with the current revision and real native quote-volume calculation. It also verifies empty results, repeated-evidence avoidance and mixed fresh batches. These are functional fixtures, not live GPT selection or provider-fill results.

Final local verification:

- `npm run test:ai-execution`: **325 passed**, including the actual new migration over its real predecessors, account/provider contracts, catalog edits, all-sixteen-symbol coverage and repeated-evidence behavior.
- `npm run test:signal-mode`: **124 passed**, including current-catalog hybrid review and unchanged original lifecycle behavior.
- Readiness and Signal workspace tests: **19 passed**. The additional twelve delivery/demand tests are also included in the AI suite above, not an extra independent count.
- Strict AI and frontend TypeScript, production build, edited frontend lint and all **40 Edge bundles** passed. Existing lint exclusions and build chunk-size notices were not relaxed.
- Playwright loaded the affected browser files successfully. The local Chromium binary is unavailable, so actual browser execution uses the normal hosted gate without weakening or bypassing it.

The source PR carries the authoritative exact-head hosted browser, SaaS/AI and actual PostgreSQL 15/17 migration receipts. Merge remains gated on those checks. The source tree is uploaded with an exact local/remote tree comparison when terminal Git authentication is unavailable; no private research worktree is included.

The previous release [PR #307](https://github.com/AbdiqafarHashi1/newhashibot/pull/307) is already merged at the base above. Its hosted AI run `49223754897`, native migration run `49223754895` and SaaS/browser run `49223755010` all succeeded, including 184 browser tests. Those receipts describe the previous release, not this new change.

## Exact continuation

1. Read PR #308's merged status and exact-head hosted receipts. If it is not yet merged, complete those gates before deployment; otherwise continue from its merged source without repeating the completed implementation or economic research.
2. Preserve this additive migration after `20261214052337_ai_standard_profiles.sql`. Deploy matching functions/frontend during the owner-directed Phase 5 setup; do not apply only the UI or only the catalog migration.
3. Restore and inspect the connected project through the existing setup sequence. Read back the actual saved catalog and source defaults, configure verified market feeds, model access/prices and the real shared paid allowance, and confirm scanner scheduling.
4. Run scoped private discovery to record actual input/output usage, latency, symbol coverage, skip reasons, profile binding and empty-result behavior. Then verify the intended channel and demo account lifecycle with actual authorized delivery/provider receipts.
5. Adjust cadence based on measured shared budget and opportunity timeliness. Do not increase calls because an earlier scan returned no opportunity. Customer returns, daily signal frequency and prop/payout performance remain empirical questions.

Do not restart the private Gold EA studies, regenerate earlier trade ledgers, relabel functional fixtures as market performance, or activate unrelated services as part of this release.
