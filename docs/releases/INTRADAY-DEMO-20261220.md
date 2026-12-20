# Intraday signals, owner demos and web updates

The 24 hours ending 20 December 2026 at 03:05 Nairobi time yielded 183 distinct crypto intraday candidates across ten symbols. Of these, 105 first failed projected net reward, 28 the market data cooldown, 9 price geometry, 7 confirmation and 1 the adverse entry limit. Of the 33 passing those checks, 29 lacked context permission. The four published intraday plans ended in one target, two stops and one timeout. Eighteen published scalp plans ended in three targets, eleven stops and four timeouts.

## Matched observation

Use candidate creation times in the half-open interval 2026-12-19 00:05 UTC to 2026-12-20 00:05 UTC. The funnel uses the latest admission and its first failure, and the linked plan for publication. For comparisons, use only the frozen eligible baseline with resolved SL, TP or TIME reference outcomes. Compare twice modeledCostPerUnit with the absolute gap between the original admission entry and candidate stop. Sum signed netR. These observations include both held and published setups. They overlap, exclude censored and pending rows and do not measure account returns.

| Baseline | Costs above half of stop distance | Other |
|---|---|---|
| Scalp | 89 outcomes, −28.322 R | 13 outcomes, +0.323 R |
| Intraday | 11 outcomes, −2.716 R | 14 outcomes, +3.470 R |

The cost threshold is a development decision based on one day of observations. It also filters out winners. Extending the four expired scalp plans for another four hours using saved 5m bars and stop-first ambiguity treatment would have produced three stops and one target. There was insufficient continuous follow-up on the expired intraday plan. Retain the one-hour scalp and four-hour intraday horizons. No prior holdout was used.

## Behavior

- Evaluate eligible intraday setups first and include a two-candle failed breakout and a delayed first retest. The new scalp cost check holds a signal if modeled costs exceed half the price distance to the stop. GPT reviews each context independently. The original account generation prompt also prioritizes intraday within existing Personal and Prop rules.
- When a Bybit crypto intraday setup has room, close half at the tick-rounded midpoint to the structural target. At verified TP1 the existing position manager places and verifies a stop at the entry price before cancelling the old stop. Keep TP2 at the original target. A return to the entry price can still incur costs. Retain one target for tighter structures. Keep all historical reference candidates unchanged.
- On approved Personal demo mirrors only, cap initial margin at 3% of unreserved free margin using 5× leverage. Existing hard per-trade risk, native depth and whole-exit grids can reduce size. Keep trading costs separate. Use the signal's entry range within a 50 bp outer bound for approved crypto mirrors. Stricter configured bounds survive. Permit one fresh native read on insufficient depth before signing. No order replay or extra entry permission.
- In an updated web client, check the build each visible minute and on return. Defer during edits, dialogs, offline periods and active use. A deployment requires publication to each host. A push without a published build cannot update an installed client.

## Deployment and next checks

Apply the strategy_intraday_runner migration before the updated market scanner. Verify all earlier plan receipts remain valid. Deploy changed functions with their existing JWT settings. Confirm the Netlify and Bolt source commits. Check the next eligible crypto publication against both provider fills and native protections, including both target orders for split trades. Check separate forward results for holds, actual published plans, demo fills and realized cost. Do not infer success from a saved intent or promote this change to customer risk settings based on reference results.
