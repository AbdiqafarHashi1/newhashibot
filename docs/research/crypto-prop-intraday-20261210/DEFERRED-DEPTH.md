# Displayed liquidity at the frozen Evaluation decisions

**Archived, unrun proposal.** The text below records the earlier design. Its disposition at the owner-requested pause is deferred.

The previous controller used stop width as a friction estimate and engine outcomes to estimate return. The next test supplies a distinct market observation, the depth on either side of the contract before the order. Retain the 823 benchmark and 350 earlier multi-offer hours, original static priority, five engines, native risk, guards, phase reset, fees and funding. The two prior selections, the calendar and the native adverse shadow outcomes come from the [December 10 package](../crypto-prop-evaluation-20261210/README.md). This test uses the same development periods.

## Two fixed priority rules

Use Binance USD-M exchange archives of cumulative quote notional within 1% on the bid and ask sides. From the five whole minutes ending 30 seconds before each signal, take the latest complete observation per 60-second bucket. Require at least three occupied buckets and a final observation at most 60 seconds behind the cutoff. Retain the observed timestamps and both amounts. If any candidate lacks a complete observation, use static order for the entire batch. Preserve single offers and native ordering for exact ties.

1. **Directional depth.** At each observation calculate (bid notional minus ask notional) divided by their sum. Rank a long by the median of these values and a short by its negative, highest first. This tests whether persistent nearby liquidity favors the direction of the proposed trade.
2. **Capacity.** Use the median opposing-side notional. Rank by the smallest fraction consumed by a reference order. Calculate reference notional using the original signal stop at the previous completed hourly close, $25,000, 1.65% nominal risk, 6 bps fees and 5 bps slippage per side, capped at 10 times equity. An invalid stop receives lowest priority. The submitted account still uses its native size. The 1% depth band is a covariate. Execution costs in the account replay continue to use the registered base and combined adverse scenarios.

Record every original batch, its source bytes or missing status, accepted samples and ranking. From these same decisions replay the original and five-day staggered accounts. Compare eventual and day-30 full completion, firm breaches, unresolved purchases and paired six-start-block intervals against static ordering in 2025, 2026 and the earlier 2024 period. Attribute changed first choices separately on collisions where all actual native shadow outcomes were available by period end. Require more fast completions, non-inferior eventual completion and no extra firm breaches in both transfer periods and both cost scenarios. The original 70% and majority thresholds and independent qualification still apply.

## Executable-side guard sensitivity

Use Bybit's public historical linear perpetual 500-level snapshot/delta archive at both previously identified Binance guard clocks. These clocks are fixed by the earlier minute replay, March 2, 2025 at 15:26 UTC for SOL and ETH and March 23, 2026 at 16:00 UTC for BTC and ETH. Restore the exact quantities, sides and modeled exit prices of the minute replay before using the book. Condition on those exit times.

Reconstruct both sides from full snapshots and ordered deltas. At the guard time and at 250ms, one second and five seconds later, take the last book update at or before the common clock. Record its age and skip stale books older than one second. Walk the closing side to the requested quantity, preserving visible levels, partials and insufficient depth. Compute the change in modeled liquidation cash by replacing only the exit prices and corresponding 6 bps exit fees. Report cash only when the whole basket fits. The existing account, entry prices, funding and day anchor are held at the Binance baseline. This measures a cross-venue exit sensitivity. It cannot adjudicate the provider's account or establish that a displayed order would fill.

Register the bounded market intervals before downloading. Exclude all reserved dates. Preserve public source digests, normalized observations and deterministic restoration instructions. Keep purchases and provider terminal state local to their existing simulation scope.
