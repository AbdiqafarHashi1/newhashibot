# Phases 1–3 customer availability and performance continuation

Date: 12 December 2026 (Africa/Nairobi). Base: merged Phase 3 PR #296, `9a1b93de118c4dcc08ef99ef2cf6ad7dd86cfe92`. Branch: `release/phases-1-3-customer-readiness`.

## Owner direction

The owner reports completing external strategy testing with Gemini and explicitly authorizes approved strategies for customer Signal Mode and execution availability, including supported demo/live environments. This completed continuation makes that authorization operational. It does not represent external test results as locally reproduced evidence. The owner's subsequent roadmap correction is authoritative: execution performance and best-lineup integration first, Phase 4 Admin UI second, Supabase restoration/deployment and connected activation afterward. See the [current protocol](../execution-breadth-20261212/PROTOCOL.md).

## Acceptance scope

| Product | Engineering acceptance | Performance objective retained for comparison |
|---|---|---|
| Crypto VIP | Existing 21-ID combined VIP release retains Crypto scope, canonical outbox, delivery acknowledgement and entitled customer visibility | 4–5 actionable signals per Nairobi calendar day, 65–75% wins, PF about 1.5 or better |
| Forex/Gold VIP | Existing combined release retains Forex/Gold scope and the same complete delivery lifecycle | 4–5 per trading day across the Forex/Gold channel, 65–75% wins, PF about 1.5 or better |
| Crypto Personal | Source-pinned approved selections reach closed-data discovery, current authority, customer account risk, sizing and native demo/live dispatch | 30% monthly; double capital over 90 days; 2–3 trades/day |
| Forex/metals Personal | Same generic customer route plus native Personal Gold Turbo selection | Same Personal objectives; individual risk and drawdown reported |
| Prop Evaluation | Native Crypto firm-aware route and Forex FTMO/FundedNext profiles retain current provider limits and supported transport | At least 70% eventual completion, majority under 30 days |
| Prop Funded | Funded eligibility, profit objective, actual reward confirmation and withdrawal effects remain separate | 5% per cycle/month objective and trading lock |
| Prop Instant | Actual provider Instant contract and trailing floor persist independently of Evaluation/Funded | 3% or account-specific provider objective and lock |

The signal cadence assumption is per channel; no clarification blocks implementation. A supported market/environment requires a real provider contract and verified account connection. Approval does not fabricate a provider product or change a firm's loss limits.

## Existing work to preserve

The latest native Signal Mode migration (`20261211072824_external_signal_native.sql`) already approves 13 native families plus eight legacy IDs (nine legacy strategy/symbol combinations). The four-strategy historical scorecard predates that owner publication decision. Preserve the current 21-ID publication controls and native exit contracts. Existing tests exercise outbox, delivery acknowledgement, revocation, entitlement and customer visibility.

Keep Cell 47, the protected Funded controls, the Personal H4 baseline and the native Gold H1 comparator. Do not relabel their saved performance. Preserve prior failure receipts and reserved final windows.

## Engineering changes and proof

Introduce an immutable `OWNER_APPROVED_EXTERNAL_TEST` release authority distinct from measured releases and qualified sets. Verify exact version, parameters, product, market, account mode and environment at selection, scanner plan creation, durable projection, authorization and dispatch. Maintain current entitlements, permissions, native stops, reconciliation and risk decisions.

Complete approved symbol/timeframe coverage, including the 20-asset Crypto profiles and H4/D1 discovery. An execution-only release does not expand the separately approved VIP catalog. Account execution receives its canonical signal and existing account-specific lifecycle. Record native Gold evaluator → conditional admission → persisted canonical signal as an integration fixture, with approval revocation and altered-configuration rejection.

Do not alter global scanner switches, start customer accounts or activate Supabase in this phase. Source availability and engineering verification are this continuation's deliverable; actual connected delivery and broker receipts follow the Admin UI phase and backend deployment.

## Performance searches

Each study freezes its grid and selection rules before scoring. Distinguish different entry mechanisms from parameter, management, portfolio and risk scenarios. Retain all trial outcomes, quiet days, unresolved positions, costs, delays, drawdowns and failed provider paths. Select on development only; evaluate locked nominees once on the declared later periods. Previously studied periods are reused research data, not untouched holdouts.

- [Forex/Gold distinct-mechanism protocol](../phase3-distinct-20261212/PROTOCOL.md): 504 configurations across session-normalized momentum and synchronized currency-relative momentum. Native Gold H1 remains the unchanged comparator.
- [Crypto performance study](../crypto-performance-20261212/): 104 predeclared strategy/filter/exit/portfolio configurations plus separate retained controls. Different risk and cost scenarios do not inflate the configuration count.

No fixed grid size proves an edge. A source-tested strategy remains available under the owner's approval when internal results are inconclusive; its performance label remains accurate. New defaults must be justified by measured benefit and parity with their implemented entry and management rules.
