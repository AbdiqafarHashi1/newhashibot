# Telegram God Mode, AI opportunity discovery and web research

Owner direction: 13 December 2026, Africa/Nairobi. This extends the professional Signal Mode and assisted onboarding releases. It does not activate production Supabase, Telegram, paid API calls or execution.

**Later owner decision:** Scout **WATCHLIST** publication is now explicitly authorized. The SHADOW-first scout suggestion and smaller trial quotas below describe the initial release proposal; use the superseding [activation attempt and expanded trial profile](PHASE5-ACTIVATION-ATTEMPT-20261213.md) for setup. The owner reported invoice payment, but actual restoration was rejected because the existing 2.0 GB database is too large for the current Free organization plan. No connected activation is established by either document.

## What the owner controls

Telegram Hub → Content now contains one channel policy editor for Free, Crypto VIP, Forex & Gold VIP and private Admin. Each audience has a master switch, versioned saved policy, individual content switches, a staged Busy day preset and a TP1 image cap of zero to three per physical channel per Nairobi calendar day.

The nineteen categories are new signals, conditional setups, TP1, TP2, stop loss, break-even, trailing updates, other management updates, expiry, cancellation, briefs, news, market analysis, opportunity watchlist, education, daily recap, promotions, TP1 images and private Admin alerts. A policy permission does not assert that the bot, channel, editorial program or global media prerequisite is connected.

Combined messages require every included category. Existing Free education editions include a VIP invitation, so those editions require both education and promotions; a pure education post can remain eligible with promotions off. Muting a category suppresses the complete combined message rather than silently rewriting its approved source.

Busy day turns off optional commentary, education, recaps, promotions, watchlists and images while preserving the owner's existing signal and lifecycle selections. It is a draft until saved. A channel pause and subsequent category changes are enforced in generation/enqueue paths and again at actual sending. Muted pending work is terminally suppressed; old work does not become a backlog to replay when permissions return. Historical market records and customer signal history are retained.

The TP1 cap counts reservations against the real physical Telegram chat, including an in-flight or uncertain delivery, so concurrent workers and overlapping logical audience mappings cannot each allocate three new images. Only an actual named TP1 event with its same-channel confirmed parent/text can generate the data-rendered PNG. TP2, stops, trailing exits and expiry remain text. An image toggle does not enable an AI image-generation API.

## Three different AI jobs

| Job | Input and purpose | Owner controls | Authority |
|---|---|---|---|
| Scanner candidate reviewer | Already-qualified candidates and their evidence; compare contextual ranking with baseline arbitration | OFF / SHADOW / RERANK, approval expiry, requests, interval and batch size | Cannot create candidates or edit executable levels; existing conflict and capacity rules remain |
| Opportunity scout | Actual completed candle snapshots already fetched by native and frozen-legacy scanners, including batches with no qualified candidates | OFF / SHADOW / WATCHLIST, symbols, snapshots, hypotheses, interval, daily requests and expiry | Produces conditional hypotheses and known-strategy suggestions; cannot enter trades or rewrite strategies |
| News web research | One explicit hosted OpenAI web-search tool call for an eligible scheduled news digest, restricted to admitted official domains | Enabled/paused, requests/day, per-market interval, output/timeout and approval expiry | Supplies cited research context; never substitutes for current price candles or a verified economic calendar |

The opportunity scout runs after deterministic signal commits and observes 32 actual completed bars per accepted snapshot. It reuses existing fetched data; it does not add an unrestricted polling loop. Initial policy limits are at most eight symbols, twelve snapshots, three hypotheses, twelve requests per Nairobi day and a thirty-minute interval. If the input byte ceiling requires fewer snapshots, deterministic trimming and omitted coverage are recorded. No opportunity is a valid result.

SHADOW keeps scout findings in Admin. WATCHLIST may publish explicitly labelled conditional observations to the matching VIP market audience only after its current policy, immutable source receipt and publication permissions pass. Free receives its own existing market context and previews; this release does not expose the private scout's full hypothesis payload to Free. Customer website feeds do not receive GPT editorial content.

The scout is a discovery aid. It does not establish a new trading edge, train model weights from every signal, automatically modify strategies or alter execution modes. Promising hypotheses need a precise rule, chronological out-of-sample tests with costs and a controlled forward comparison before admission as new strategies.

## Web research and cost

Normal reviewer, scout and editorial API requests remain tool-free. News research alone uses Responses web search, one permitted tool call, domain filtering, low search context, bounded output and no paid retry after an uncertain response. It starts disabled. Proposed first connected limits are four research requests per day across both markets and a thirty-minute per-market interval.

The research receipt contains the real provider response, usage and tool-returned citation URLs. Only admitted HTTPS primary-source hosts are retained. A research memo is explicitly labelled a search-assisted summary, with retrieval time distinct from publication time. It is not described as a complete retrieved article or independent verification. The subsequent analysis must cite admitted news evidence and retain its limitations. A failed or absent market-price feed cannot be repaired by a web snippet.

Web tool fees and model tokens share the existing atomic dollar/token allowance ledger. The system reserves a conservative ceiling before submitting a request, settles actual reported usage and retains a full reservation for unknown charges. Search-tool pricing has an explicit expiry; a stale price or expired approval holds new research. Excess provider usage pauses the shared budget. An ordinary text settlement cannot bypass the web fee.

Prices verified on 13 December 2026: OpenAI hosted web search is $10 per thousand calls plus model-priced search content tokens. The configured analysis model's current short-context price is recorded in the existing model price table; setup must confirm access and prices. The web reservation allows for both model passes around the search tool, rather than budgeting only the short user prompt. Reservation is not an assertion that the provider charged that amount.

For the owner's displayed $87 initial credit, verify the actual available balance and expiry before enabling. A proposed $75 HashiBot period ceiling leaves $12 for reconciliation or other uses only if the entire $87 is still available. Over 27 days, $75 is about $2.78 per day on average. The existing $5 busy-day maximum is a ceiling, not a spending target or a guarantee of lasting all 27 days. Set the token cap high enough for useful bounded calls while retaining the dollar cap. Other applications in the same API organization can consume credits outside HashiBot's controls.

Rendering a card or a candle chart from recorded data uses application compute/storage but no OpenAI image-generation tokens. Asking an image model to invent artwork, sending images to a vision model, or using hosted web search consumes billable API usage. This release retains TP1-only automatic images. Exact annotated charts, reusable educational illustrations and evidence-based sentiment visuals are useful future extensions; imagined future candles must never be presented as observed prices.

## Connected activation sequence

1. Restore the existing Supabase project and follow [Phase 5 connected setup](PHASE5-CONNECTED-SETUP.md); reconcile old schedules, bot identity, room mappings, providers and permissions first.
2. Apply the reviewed migrations in order: opportunity scout `20261213031434`, bounded web research `20261213031923`, and channel content controls `20261213031939`, after their existing budget/reviewer/publication dependencies. Deploy matching functions, including `market-scanner`, `intelligence-engine`, `phase-o-agents`, `phase-o-worker` and the canonical publication worker.
3. Read back each channel's actual prerequisites. Begin with a dedicated controlled Telegram test audience. Check separate TP1/TP2/SL switches, channel pause/resume, Busy day and image cap without sending synthetic results to customers.
4. Enter the API key through server secrets and configure the actual credit period and shared allowance. Enable reviewer SHADOW and scout SHADOW for the owner's requested testing. Keep customer WATCHLIST/RERANK off until inspected; the owner controls subsequent promotion.
5. If the key supports the selected model's web search, enable one bounded news test, inspect real citations and billing, then allow the proposed four-per-day limit. Pause all News audiences and confirm no new scheduled paid research occurs. Restore one intended audience and confirm its publication permission.
6. Observe a day of real schedule operation: per-channel volume by category, duplicate suppression, delivery latency, usage by operation, rejected/held work and missing feeds. This checks service operation; it cannot establish strategy performance in 24 hours.

## Required new receipts

| Connected test | Pass evidence |
|---|---|
| Saved owner controls | Actual versioned readback for all four audiences; unavailable backend never shows a successful save |
| Last-minute pause | Pending delivery muted before dispatch is suppressed, recorded and absent from Telegram |
| Resume | Old suppressed work remains suppressed; only fresh eligible work is considered |
| TP1 image quota | Same physical room cannot exceed its Nairobi-day quota under concurrent workers; text remains independent |
| Reviewer SHADOW | Real baseline/AI/final choices plus actual shared-budget usage; original selection remains in force |
| Scout SHADOW | Real scanner candle provenance, including a batch with zero qualified candidates; no subscriber publication |
| Optional scout WATCHLIST | Current exact saved hypothesis reaches only its permitted market audience, with conditional label and expiry |
| Web research | Actual completed search, admitted citations, real usage and separate tool fee; missing prices still hold analysis |
| Budget | Duplicates do not respend; unknown charges remain reserved; expired approval and exhausted allowance do not dispatch |

Code and controlled tests do not replace these connected receipts. No production AI quality or complete signal-buyer journey is claimed by this release alone.

## References

- [OpenAI web search](https://developers.openai.com/api/docs/guides/tools-web-search)
- [OpenAI pricing](https://developers.openai.com/api/docs/pricing)
- [OpenAI images and vision](https://developers.openai.com/api/docs/guides/images-vision)
- [Signal AI review and onboarding](SIGNAL-AI-REVIEW-AND-ONBOARDING-20261213.md)
- [Professional Signal Mode](PROFESSIONAL-SIGNAL-MODE-20261213.md)
