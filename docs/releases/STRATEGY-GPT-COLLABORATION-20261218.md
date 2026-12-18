# Strategy scanner and GPT collaboration

Date: 18 December 2026. Owner instruction: improve actionable signal frequency, preserve Scalp/Intraday/optional Swing, give GPT a meaningful assessment role, inspect harsh filters, and keep public conditional posts off.

## What this release changes

The VIP signal source combines closed-candle strategy candidates with a current, source-bound GPT context assessment. The deterministic detector fixes confirmation, stop, target and holding period. GPT evaluates the observed regime, permitted families/directions/tracks, rank and concrete invalidation. The final source quote and estimated trading costs determine whether the unchanged plan remains actionable.

The three complementary families are trend pullback, breakout retest and failed-breakout reclaim. Scalp uses 5-minute triggers and a one-hour maximum hold; Intraday uses 15-minute triggers and a four-hour maximum hold. Optional Swing keeps its explicit 1-hour trigger and 48-hour holding contract. The saved Swing switch is preserved; implementing the feature does not silently turn it on.

Each five-minute scheduled pass can discover candidates. GPT context refreshes at most once per 30 minutes, remains valid for at most 45 minutes, and retains the shared dollar/token and remaining-period budget. The extra context limit is 48 requests per Nairobi day. A setup uses an existing valid assessment before any paid refresh; it does not wait for a model response at the entry trigger. A pass making a context request defers the original account AI request to the next scheduled pass, avoiding two long paid requests on one deadline.

Original AI discovery continues for account consumers. New collaboration plans bind only SIGNAL profiles and cannot authorize an account execution. Their original/source provenance is explicit: `STRATEGY_GPT`, an immutable rule candidate hash, a real paid context run/response, the actual model-generation time, and a separate deterministic creation time. A signal does not reserve the same symbol for an account's independent analysis. Existing account protection and active source management remain intact.

## Filters changed and retained

- Public WATCH posts remain off. Internal observations and context review are not subscriber signals.
- Only actual ACTIVE admissions consume the five-per-channel daily allowance. Unused WATCH reservations are reclaimed; account quotas are untouched.
- A strategy entry has a fixed deadline of no more than five minutes from its confirming close. The deadline never restarts on another scan. Subscriber delivery must still occur within 90 seconds of the actual admitted quote, and before the earlier source/context/plan deadline.
- The new source uses an explicit economic entry zone instead of a model-selected tiny chase allowance. Original stops and targets never move to satisfy admission.
- New source admission requires at least 1R net reward after the declared costs. The old AI profile's 1.5R gross, fixed ATR geometry and 0.25R chase preferences do not silently apply again to the new source. They remain unchanged for original AI account discovery.
- Native Bybit keeps its actual spread, book size/minimum order, funding and mark-divergence checks. Its existing conservative reference scenario remains 11 bps round-trip fees plus 5 bps slippage, observed spread and applicable funding. This is a disclosed signal reference assumption, not a customer's actual negotiated fee.
- Configured Forex requires real bid/ask and an explicit saved source cost policy. Missing costs never become zero automatically. BID-source entry spread is not charged twice.
- A fresh quote is compared to the confirming close and source time. A small difference between venue time and local plan assembly does not become a new rejection filter. Native quotes retain a 15-second age limit; configured Forex retains a 30-second age limit.
- GPT has no arbitrary A+ or invented probability requirement. It can HOLD for a concrete conflict. Context drift uses the observed 1-hour regime (15-minute fallback), not a tight 5-minute ATR bound that would reject ordinary movement during a 30-minute cache period.
- A failed provider, candidate or optional comparison cannot suppress an unrelated market's valid candidate. A newer assessment covering a source takes precedence, including an explicit HOLD; an assessment missing that source does not erase a still-current earlier assessment for it.

The detailed [filter audit](../audits/SIGNAL_FREQUENCY_FILTER_AUDIT_20261218.md) distinguishes accounting, timing, market-data and economic constraints.

## Market-data diagnosis and correction

Crypto, Gold and the three Bybit Forex perpetuals are distinct instruments. A reachable API and valid candles do not establish sufficient short-term movement or cheap execution. The saved-candle smoke replay found patterns in both markets, but most Forex perpetual patterns failed even an optimistic cost-only necessary condition. Those counts are not delivered signals or measured profitability; their historical spread, depth and matching GPT context were unavailable.

Crypto's Bybit preference no longer overrides conventional EURUSD/XAUUSD-style instruments. New conventional Forex discoveries use the selected OANDA or dedicated MT5 reader. Existing plans always retain their original source and price basis. OANDA and MT5 now expose a fresh-quote path for final admission, with actual source timestamps and verification authority; no candle close is renamed a fresh quote.

A production read-only `connection_status` inspection returned HTTP 200 at 21:21 EAT. It reported `UNCONFIGURED`, with no OANDA token/account and no dedicated MT5 feed present. The response contained no credentials, account identifiers or feed identifiers, and explicitly recorded no generation and no message. The code and secure setup surface are ready; a normal broker Forex feed cannot be claimed live until the owner supplies and verifies the connection. Existing Bybit Gold and native contracts remain identifiable by their actual source.

The secure Forex setup panel is accessible alongside Bybit coverage. Selecting a new instrument and its cost policy remains explicit. Official OANDA documentation requires a v20 account and access token for pricing and candles: <https://developer.oanda.com/rest-live-v20/introduction/> and <https://developer.oanda.com/rest-live-v20/pricing-ep/>.

## Comparison protocol

The candidate ledger freezes the first candidate, bars, costs, quote and first GPT decision. Later context updates cannot relabel the first decision after observing outcomes. The rule-only economic baseline and the GPT-selected subset share those frozen observations. Actual collaboration publications have their separate immutable ACTIVE/lifecycle records. Original AI account-source results remain a separate cohort; comparing them is descriptive, not a randomized claim of causation.

The observer records TP, SL, time exit, pending and censored cases using subsequent real source bars. It uses stop-first treatment when a complete bar touches both levels, a worse open for adverse gaps, and only the close of a partially pre-entry candle. Missing bars remain censored and repairable. It does not invent fills or prices, and unresolved cases do not become wins. Costs remain the original entry-time assumptions.

Comparison work runs after live discovery, with a bounded read/time budget and fair rotation. It cannot publish, trade, buy a GPT request or block entry decisions. Healthy unchanged outcomes avoid a timestamp-only write when the queue is small. Outcomes are reference results, never provider execution PnL.

The first useful comparison should report, separately by market, track and family: candidates, valid economic baselines, GPT approvals/HOLD reasons, actual admissions, delivered signals, rejected/delayed deliveries, completed/pending/censored outcomes, net expectancy, profit factor and drawdown. Five daily entries per channel and a higher win rate are targets; this release does not establish either result.

## Verification and release order

Focused tests cover detector causality and both directions; source identity and live quote freshness; immutable brackets and costs; cached context and factual invalidation; current source/candidate/paid receipt hashes; exact database admission acknowledgments; private RLS/ACL boundaries; signal-only account isolation; actual ACTIVE-only quota wrappers; timezone rollover; frozen comparison labels; conservative future outcomes; and actual scanner/watcher endpoint integration.

The new database tests run the real migration chain with an actual reserved/settled model receipt fixture, not a mocked approval result. The browser application typecheck and production web/server build passed. The isolated worktree needed its already-tracked sparse `server/ai-route-boundary.ts` restored to run the optional server bundle; no server behavior was changed. All 45 local Edge entry points bundle successfully.

Deployment order:

1. Apply `20261218180310_actionable_signal_accounting.sql` and `20261218181051_strategy_gpt_context_authority.sql` after their real-chain tests.
2. Deploy the changed Edge dependency closures, keeping existing endpoint authentication settings.
3. Verify schema/permissions, conditional OFF settings, and runtime endpoints.
4. Enable the saved strategy/GPT flag under the owner's existing authorization, preserving Scalp/Intraday/Swing and spending settings.
5. Observe a real context receipt and subsequent candidate/admission/delivery results. Do not manufacture a trade to prove frequency.

The custom-domain frontend is hosted through Bolt. The repository's Netlify mirror can verify an exact build, but a mirror deployment does not prove that Bolt has published the updated Admin controls. Final connected release evidence must state that distinction.

This is engineering and operational evidence. No final holdout was retuned, no old economic ledger was regenerated, and no profit target is promoted by the tests.
