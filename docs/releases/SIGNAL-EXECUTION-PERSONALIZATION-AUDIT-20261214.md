# Signal Mode and AI execution: personalization audit

**Historical audit:** the owner subsequently approved shared standard profiles and deliberate abstention. The [implementation release](STANDARD-PROFILES-AND-ABSTENTION-20261214.md) supersedes the pending-repair statements below. This document preserves the exact pre-change findings.

## Scope and observed state

Date: 14 December 2026, Nairobi. Audited source: `6188ce67c6ffc015eabe8748f9e80bb89bb9b27a`, independently confirmed as GitHub `main` during this audit. Working branch: `codex/signal-execution-personalization-20261214`.

The owner has stopped the Gold Personal EA research and redirected the project toward Signal Mode and AI-origin executions. Preserve the private EA source, experiments, full trade ledgers and negative findings. Do not resume experiments or publish the EA as part of this continuation.

The existing HashiBot Supabase project, `uqiwbzfcntlcyyewawfc`, returned `INACTIVE` from both project-list and project-detail reads during this audit. This is a current observation. The previous restoration/billing notes are historical and were not reverified. No project restoration, billing change, database mutation, deployment, paid model request, Telegram message or provider order was performed.

This audit changes documentation only. The architectural gaps below remain unimplemented. Source integration is not proof of hosted deployment or connected behavior.

## Answer to the owner's question

HashiBot shares AI market analysis, then routes public signals and separately evaluates each execution account. The execution path is not an unconditional broadcast of every trade to every account. However, GPT is not currently briefed on each account's Personal/Prop mode, phase, balance, target or preferred holding period. Trading-style personalization is incomplete.

The current original-opportunity model request contains global scalp/intraday permissions, market/channel-tagged observations, admitted context, policy identity, timestamps and a maximum plan count. It contains no list of individual account objectives or room-specific trading-style preferences. The model request does not include this ChatGPT conversation or previous conversation state.

Sources: [generator and prompt](../../supabase/functions/_shared/ai-opportunity-generation.ts), [model adapter](../../supabase/functions/_shared/ai-generation.ts), [discovery runtime](../../supabase/functions/_shared/ai-opportunity-runtime.ts).

## Current architecture

1. Shared discovery selects a bounded rotating market batch. Each selected instrument contributes one selected timeframe in that pass, with 32 completed candles and derived facts. Admitted news/calendar context can accompany it.
2. GPT proposes conditional original plans, or explicitly returns no opportunity. A plan has its own direction, confirmation, stop, targets, expiry, holding duration and management terms.
3. A separate GPT review can approve existing strategy candidates for the hybrid Signal Mode path. In the intended AI/hybrid configuration, reviewer mode must be `REVIEW`; optional historical configurations are not equivalent.
4. Code routes crypto plans to Crypto VIP and forex/metals to Forex & Gold VIP. Free receives sampled previews with private prices omitted. Code checks destination and lifecycle authority again at publication.
5. Confirmed original AI plans are considered separately for execution accounts. Account code checks permitted assets, provider/instrument mapping, current costs and quotes, objectives, capital, loss room, native positions and pending reservations.
6. Each account can take, reduce, wait, skip or pause. A phase target or harvest target can stop new entries independently of other accounts. Position management continues when new entries are paused.

Sources: [observation builder](../../supabase/functions/_shared/scanner-observation.ts), [source/publication migration](../../supabase/migrations/20261213120000_ai_opportunity_runtime.sql), [publication renderer](../../supabase/functions/_shared/ai-opportunity-publication.ts), [account admission](../../supabase/functions/_shared/ai-execution-admission.ts), [objective planner](../../supabase/functions/_shared/account-objective-planner.ts).

### What is personalized today

| Concern | Current behavior |
|---|---|
| Public destination | Market and access/content policy select the room. |
| Account assets | Shared roster inheritance or explicit account allowlist, plus actual provider support. |
| Personal capital | Approved capital/risk budget, costs, minimum order feasibility and concurrent exposure. |
| Evaluation | Purchased phase terms, remaining profit target, minimum trading days and available loss room. |
| Funded/Instant | Account cycle and selected harvest policy, with provider requirements kept distinct. |
| Position management | Original immutable plan, supported native management, actual fills and lifecycle. |
| Account preferred trading style | No account-specific scalp/intraday/timeframe policy exists. |
| Public-room preferred trading style | Message-category switches exist; horizon filters do not. |
| Discovery purpose | Global source policy; no active-consumer brief is supplied before generation. |

Sources: [account policy](../../supabase/functions/_shared/ai-execution-account-policy.ts), [asset eligibility](../../supabase/functions/_shared/ai-account-asset-eligibility.ts), [Telegram content policy](../../supabase/functions/_shared/telegram-content-policy.ts).

### Swing qualification

Original AI opportunity contracts support `SCALP` and `INTRADAY` only. Scalp is bounded to four hours and original intraday plans to 24 hours; these are maximum permitted durations, not promised holding times. Existing strategy catalogs have separate swing strategies. Their presence does not mean GPT currently originates swing plans or that AI-only execution consumes those legacy strategies.

Source: [opportunity contract](../../supabase/functions/_shared/ai-opportunity-contract.ts), [strategy catalog](../../supabase/functions/_shared/vip-engine/release-catalog.ts).

## Specific gaps before claiming destination-aware activation

### 1. Consumer style profiles are absent

The global source can enable scalp and intraday, but an individual account cannot restrict itself to intraday, set a shorter holding limit, or communicate its preferred session to discovery. The provider receipt can reject unsupported holding durations, which is different from an owner's trading-style preference.

Add a versioned consumer profile with supported tracks, execution timeframes, maximum holding duration, allowed assets, permitted session/overnight behavior, source/provider compatibility and permitted management. The account's actual purchased provider rules remain independently binding. Avoid silently inventing economic preferences for existing accounts.

### 2. Source and execution disagree on 5m intraday

The original plan validator accepts `INTRADAY` on `5m`. Account asset eligibility rejects that combination as `CANDIDATE_INVALID`, allowing a source-valid plan to be publishable for VIP but unusable for execution.

A focused in-memory Node reproduction during this audit validated and hashed a 5m intraday plan successfully, then obtained exactly `['CANDIDATE_INVALID']` from account eligibility. The existing `tests/aiPolicy/assetEligibility.test.ts` also explicitly expects 5m intraday rejection. No strategy replay or market-performance test was run.

Recorded output from that focused reproduction:

```json
{
  "track": "INTRADAY",
  "timeframe": "5m",
  "sourceContract": "accepted",
  "planHashVerified": true,
  "executionCandidateReasons": ["CANDIDATE_INVALID"]
}
```

Repair through one shared track/timeframe/holding contract used by prompt construction, input selection, parsing, plan validation and account admission. Preserve and test declared behavior for existing immutable plans; do not change execution rules merely to admit an incompatible source output.

### 3. Generic readiness does not prove AI readiness

The generic Signal Mode readiness loader checks the earlier scanner/product configuration. It does not verify the original AI source program, its roster, required strategy reviewer authority or account-specific AI admission configuration. It already labels connected delivery as unproven.

Extend the readiness view to report each actual AI component and its deployed configuration. A green generic panel must not be presented as proof that original AI publication and account execution are working.

Source: [readiness assessor](../../supabase/functions/_shared/signal-mode-readiness.ts).

### 4. Independent source and scanner switches need explicit handling

Original AI discovery has its own `OFF` / `SHADOW` / `PUBLISH` setting. Legacy scanner SHADOW alone does not suppress AI publication. AI watching occurs before the older conditional-enabled guard.

Rehearsal must explicitly set the original AI source to SHADOW/OFF and keep account entry authority paused. Activation reporting must show these separate states clearly. Do not collapse all controls into one inferred status.

Sources: [scanner integration](../../supabase/functions/market-scanner/index.ts), [publication runtime](../../supabase/functions/_shared/canonical-publication-runtime.ts), [watcher](../../supabase/functions/conditional-watch/index.ts).

### 5. Candidate ranking may be blocked by an already ineligible candidate

Source tracing shows that batch ranking selects candidates when their objective data is present without first carrying every admission failure into ranking. Same-symbol capacity can therefore block final authorization after a candidate outranks a usable alternative. Final authorization still rejects the ineligible order; the concern is missed/delayed eligible opportunities and misleading review state.

This is a source-trace finding, not a reproduced provider incident. Reproduce it with a focused occupied-symbol/high-reward versus free-symbol/lower-reward fixture before changing behavior. Carry explicit preflight eligibility into ranking while preserving account-level PAUSE/target-stop reviews and their latches. Do not merely discard all blocked rows and lose their account controls.

Sources: [batch authorization](../../supabase/functions/_shared/production-account-authorization.ts), [admission candidate creation](../../supabase/functions/_shared/ai-execution-admission.ts), [capacity reasons](../../supabase/functions/_shared/ai-execution-capacity.ts).

## Recommended architecture

Retain shared market data and reusable analysis. Group compatible consumer requirements into explicit trading briefs, such as crypto intraday or forex/metals scalp, and include the relevant brief in discovery. A brief may serve multiple accounts or channels; a separate paid model call for every account is unnecessary.

Destination suitability should be checked both before requesting a plan and before delivery/admission. A named, immutable scalp plan remains a scalp plan wherever it is used. Do not silently change its target, stop or duration to make it fit another mode. GPT should not assign quantities, override loss limits or infer provider permission.

Account code remains responsible for current capital, remaining target, drawdown room, correlation, native exposure, reservations and order feasibility. Public Signal Mode needs a clear subscriber brief and readable labels; it does not need a subscriber's private balance to publish a shared market plan.

Personalization is a suitability improvement. It is not evidence of a higher win rate, monthly return, challenge pass rate or payout.

## Concrete continuation

1. Preserve the paused Gold research. Start from this audit's pinned source and read the latest connected-setup and AI execution release notes; do not restart historical grids.
2. Implement consumer policy end to end, including persistence, admin/account UI, discovery input, publication filter and account admission. Keep existing economic preferences explicit.
3. Repair the shared timeframe contract and reproduce/fix the ranking issue. Add only focused regressions for the observed gaps.
4. Add AI-specific readiness reporting and explicit independent control states.
5. Restore the existing backend through the permitted project setup path. Recheck current restoration requirements rather than treating the previous billing note as today's fact.
6. Once healthy, reconcile hosted migrations, functions, schedules, destinations and account controls against the reviewed source before enabling anything. Validate actual feeds, secure credentials and the saved spending configuration.
7. Prove a source-SHADOW plan reaches exactly the intended eligible consumers, then collect deliberately authorized publication and demo-provider receipts. A synthetic transport check and a genuine market-triggered signal are different evidence.

Focused acceptance cases should include an intraday-only account rejecting a scalp, a provider-incompatible holding period being held, a completed harvest cycle accepting no new entries, the same plan producing different permitted sizes for two accounts, an occupied symbol not starving an eligible alternative, and a paused source/account preserving management of existing positions.

No new source features, fixes, deployment, activation or performance result are claimed by this documentation checkpoint.
