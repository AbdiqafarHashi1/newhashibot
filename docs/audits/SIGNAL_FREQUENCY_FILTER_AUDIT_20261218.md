# Signal frequency: filters, accounting and comparison contract

Date: 18 December 2026. This audit accompanies the strategy/GPT collaboration work. It describes the inspected code and the intended comparison; it is not a backtest or a claim that five signals per market have been demonstrated.

## The operational target

The owner's target is five actionable Crypto VIP entries and five actionable Forex/Gold VIP entries per Nairobi day. A WATCH, market brief, expired setup, private demo diagnostic or repeated update does not count as a new actionable entry. Public conditional posts remain an independent content control and must stay off under the owner's current instruction.

## Findings and treatment

| Check or restriction | Existing behavior | Treatment |
| --- | --- | --- |
| VIP daily allowance | `ai_opportunity_publication_truth` reserves one of five slots for either WATCH or ACTIVE; a delivered WATCH exempts its later ACTIVE from another admission. Demand disappears when five slots are occupied. | Repair: reserve only for an actual ACTIVE event. Refund only unused VIP WATCH reservations; preserve account receipts and every historical entry. Keep five actual entries per room as the present allowance. |
| AI-only scanner counters | The discovery lane returns `confirmed: 0` and `candles: 0` regardless of the committed result. | Report actual admitted entries and actual observations. A successful scan with no entry stays distinct from a failed scan. Do not infer delivery from discovery. |
| One shared response ceiling | The source program's plan ceiling is shared across both markets. Independent eligibility can be lost before the model returns its short list. | The collaboration detector should identify candidates independently; compare admission and rejection by market. Do not create entries to fill a target. |
| All assets must fit one narrow immediate deadline | Original GPT plans must be generated, validated, quoted and published within 90 seconds of the confirming candle. | Cached context review is separate from the deterministic trigger clock. New candidates may enter within five minutes of their actual closed candle, with a quote no older than 15 seconds for native Bybit or 30 seconds for configured Forex. Publication must still occur within 90 seconds of that observed entry quote and before the candidate/context expiry. Paid `generatedAt` stays the real cached GPT time; `candidateCreatedAt` identifies deterministic assembly. |
| Tiny model-selected chase allowance | Historical plans selected 0.05R–0.10R despite a 0.25R ceiling; confirmation can overshoot that range before the next executable quote. | Deterministic plans should define an evidence-based entry range using current structure, volatility and remaining reward after costs. Recompute current affordability; never widen an existing published plan or move its stop. |
| Mandatory future confirmation | The former prompt/profile wording favored conditional setups even when a completed candle had already confirmed a trigger. | Deterministic completed-candle triggers can supply immediate candidates; GPT reviews the market context and contradictions. Future unconfirmed conditions do not become public entries. |
| Blanket model uncertainty | Prior prompt versions ended with an instruction to abstain when uncertain, encouraging broad rejection in an uncertain market. | Distinguish a specific invalidation or material conflict from ordinary uncertainty. Require a concrete review reason and count it. Missing optional news is unknown context, not invented clearance or an automatic price-data failure. |
| Rejection loses another candidate | The original structured-response parser validates the whole response; one malformed plan can fail the generation. | Preserve batch/source integrity, but record each independently evaluated candidate and its exact reason. A rejection must not silently erase unrelated valid detector evidence. |
| Data source and symbol contract | Bybit linear TradFi names are distinct instruments from broker Forex; nonexistent or invalid contracts cannot be supplied to GPT as though valid. | Use the configured actual provider and exact mapping. Report missing coverage explicitly. Do not substitute spot, perpetual and broker prices without a verified mapping. |
| Structural stop and target geometry | Current AI profiles require 1.5R weighted gross reward, a 0.5–4 ATR stop and a target no farther than 12 ATR; a runner needs TP1 at 1R and TP2 at 2R. | These are explicit geometric criteria, not win probabilities. Keep published plans immutable. A collaboration policy must state its own tested criteria rather than accidentally inheriting every AI-generation preference. |
| Net reward after costs | Native Bybit admission requires `(reward − cost) / (risk + cost) >= 1`; cost includes spread, 16 bps fee/slippage reserve and applicable funding. | Retain an explicit positive cost-aware admission check. Use costs appropriate to the actual source/instrument. Unknown cost is not zero. Never stretch targets or tighten protection to manufacture a passing ratio. |
| Source, quote and order validity | Real closed bars, continuity, exact identity, a fresh executable quote, spread/depth, source-use rights and no duplicate active symbol are checked. | Necessary admission evidence. Failures must be visible as explicit reasons. A quota or GPT opinion cannot override missing evidence. |
| Account execution policy | Account permissions, A+ execution profile, capital, margin, position limits, native protection and entitlement remain downstream of signal discovery. | Preserve them. Signal discovery is not an account order. The initial strategy/GPT collaboration scope is subscriber Signal Mode only. |

## Why gross reward can look acceptable and still fail admission

The native check includes trading cost in both the prospective gain and the possible loss. If the original stop distance is `r` and modeled round-trip cost is `c`, a net reward ratio of at least one requires gross reward of at least `r + 2c`.

For example, a 10 bps stop with a 16 bps round-trip reserve needs at least 42 bps of gross reward, before any additional spread or funding. A nominal 1.5R target supplies only 15 bps. Removing the final cost check would allow a trade whose apparent geometry concealed most or all of its payoff. The detector should evaluate feasible structural targets and the actual source's costs before asking the model to endorse the setup.

## Comparison evidence

The useful comparison is the same candidate population at the same observation time:

1. Freeze the strategy identity/version, observation identity, source, completed-candle timestamp, entry reference, original stop/targets, holding limit and candidate hash.
2. Evaluate the baseline with the same first fresh quote, original levels and explicit cost policy. Record the exact economic pass/rejection reason without reserving a live room slot. Final live admission applies the source's duplicate rules, current room permission and five-entry budget separately.
3. Freeze the first GPT context decision alongside that baseline quote. Bind it to the actual paid response, immutable input hash, applicable symbol/track/side/strategy scope, approval time, expiry and invalidation boundaries. A later APPROVE may permit a current live entry, but cannot retroactively relabel an earlier HOLD in the matched comparison. Cached review never becomes a claim that GPT generated a new price plan.
4. Record final admission separately from model approval and Telegram delivery. Retain rejected candidates; otherwise the comparison suffers from selection bias.
5. Observe subsequent source bars for both the baseline candidates and the accepted subset. Label these as reference outcomes, not provider fills. Apply the same chronological exit and cost assumptions to both populations, identify stop/target collisions, and leave missing or incomplete histories unresolved.
6. Report eligible candidates, GPT vetoes, actual entries, delivered entries, outcomes, net R, losing trades and unresolved observations by market and style. Historical GPT-only runs are a separate reference cohort unless the exact contemporaneous candidate inputs are available.

No win rate, profit factor or frequency improvement is established by compiler tests, fabricated fixtures, a WATCH receipt or a single admitted entry.

The aggregate describes candidate selection, including potentially overlapping candidates. It is not a simulated portfolio with account sizing, capital reuse or a duplicate-position allowance. Rules-only outcomes and the subset approved at the first quote share the same frozen costs and exit observations; actual subscriber admissions are a separate count. A profit factor is null when there are no observed losing outcomes, and expectancy is null before completed outcomes exist. The API always returns `performanceEstablished: false`. The original GPT-only plan history remains a separate, unmatched reference cohort.

## Code evidence

- `supabase/migrations/20261218020200_consumer_limits.sql`: original slot allocation, daily demand and account limits.
- `supabase/migrations/20261218180310_actionable_signal_accounting.sql`: ACTIVE-only slot repair, VIP-only refunds and Nairobi-day retry behavior.
- `supabase/migrations/20261218181051_strategy_gpt_context_authority.sql`: real context receipts, immutable candidate/baseline evidence, current quote economics, subscriber-only admission, conditional OFF repair and bounded comparison aggregate.
- `supabase/functions/market-scanner/index.ts`: original AI-only summary counters.
- `supabase/functions/_shared/ai-opportunity-generation.ts`: prompt, response ceiling, source validation and immediate expiry.
- `supabase/functions/_shared/ai-opportunity-lifecycle.ts`: quote, chase, funding and net-reward admission.
- `supabase/functions/_shared/ai-consumer-profiles.ts`: shared geometric floors and holding scopes.
- `supabase/functions/_shared/ai-execution-admission.ts`: separate account admission authority.
- `tests/aiPolicy/actionableSignalAccounting.database.test.ts`: actual paid-source/publication SQL chain, WATCH-to-ACTIVE counting, VIP/account isolation, per-room limits and Nairobi midnight regression.
- `tests/aiPolicy/strategyGptAuthority.database.test.ts`: real context-to-publication authority, original-source isolation, configured Forex, empty/HOLD reviews, immutable first labels, observed outcomes, admin controls and aggregate semantics.
