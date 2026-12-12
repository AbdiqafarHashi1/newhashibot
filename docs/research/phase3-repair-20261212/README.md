# Phase 3 repair and next research round — 12 December 2026

## Decision

Continue on `release/phase3-forex-gold`, PR #296. Preserve the Gold H1 RSI fixed-exit candidate as a development control and preserve existing Signal/Crypto releases. Complete account-mode integration separately from strategy-performance research. The owner's development and environment-wiring authorization persists; this repair does not submit broker orders or claim commercial performance.

The next research round prioritizes two distinct information sets: same-time-of-day normalized momentum and cross-currency relative momentum. Repeating M1 EMA/channel/z-score baskets, unchanged failed-reclaim entries, London-fix trades, or the frozen Gold BLS continuation is not the next experiment.

The previous recorded shortlist used 4,416 discovery configurations. That is extensive configuration search, not 4,416 independent economic ideas. The six-month Gold comparison remains conditional research evidence. Its 5.89% Personal, 1.57% Funded, and 1.07% Instant monthly scenario averages do not meet 30%, 5%, and 3% targets. Their cost stress retains observed spreads and doubles modeled commission/slippage; it does not double all costs. The monthly accounts were independent and lacked a full withdrawal lifecycle.

## Repairs completed

### Sequential admission and account accounting

The old challenge study used eventual exit time to decide whether a trade was admitted near reset/deadline. The repaired model admits using entry time and the existing strategy's declared six-hour maximum horizon. Actual exit time remains relevant to settlement and occupied slots.

FTMO uses Europe/Prague with DST. FundedNext has two separately reported fixed-offset sensitivity cases, GMT+2 and GMT+3. These are not a verified seasonal server calendar and must not be combined as independent evidence.

Whole-trade MAE is now a retrospective stress diagnostic. It cannot overwrite cash balance or invent an early protective exit. Reports distinguish booked firm-floor crossings, internal peak stops, daily locks, and potential stress-floor crossings. A balance pass is not proof of intraday provider survival. Positions missing from the original source ledgers because of gaps or month edges remain missing; this repair cannot recover them.

### Provider review

- FundedNext Quick Strike uses gross profit from profitable trades, not cycle net profit. Missing or inconsistent inputs require evidence. A small numerical tolerance handles floating-point aggregation only; the 30% threshold is unchanged.
- FundedNext Instant repeated cycles carry the prior floor and the smaller post-withdrawal gap. New profit starts moving that floor immediately.
- Reward eligibility, the internal +5%/+3% objective, and an explicit early-harvest request are separate.
- Reaching +3% with unmet FTMO Instant consistency returns an objective review with the unmet condition visible.
- Reward flags cannot advertise eligibility after a provider breach or floor crossing.
- FundedNext automation evidence identifies platform, original USD account size, and EA entitlement. The account's signed terms and any additional architecture restrictions still need reconciliation.

The helper remains a review function. It does not implement Instant storage, authenticated evidence, dispatch, or payouts by itself. Three older monthly-study callers now supply the newly explicit synthetic evidence fields; their older reset/MAE limitations remain documented.

### Avoiding repeated work

The acceptance workflow retains engineering checks on pushes. Its expensive raw-price studies run when their dependencies change or on manual dispatch. The separately affected sequential comparison restores the existing trade artifacts. Skipped studies explicitly supply no new economic result.

## Corrected replay receipt

Input run: [48928815256](https://github.com/AbdiqafarHashi1/newhashibot/actions/runs/48928815256), source revision `ef9a1e5d5a3f6717a698de9cedf6b9d8bb2c6d9a`.

| Input | Artifact | SHA-256 of downloaded ZIP |
| --- | --- | --- |
| XAUUSD | 16597345949 | b11ed8c4b54c41afb33b9806e9c0e8e772c62dac7b1d386dbc376d2be9d9d60a |
| EURUSD | 16596832857 | 5ee9683d5dd31bf8b3917409bffc039845991638e3a4f290d598b9b33deca7cf |

Both archives were restored and verified; no new price history or reserved holdout was opened.

The corrected study produced 48 scenario rows. Every 30-day scenario still had **0 full modeled passes from 22 overlapping weekly starts**. The Gold-only bounded-sprint FundedNext ordinary-cost case had **1/14** full 90-day passes, at **80.125 days**, in each fixed-offset sensitivity. Those are the same underlying history, not two independent successes. Under the adverse commission/slippage case it had **0/14**. This does not establish a commercially adequate evaluation engine.

All scenarios and limitations are in [sequential-v2-summary.json](sequential-v2-summary.json). Full deterministic result SHA-256: `e6d5eebe46da29a76be92fb1c25f925d7d67231d1fcdf867a0ea221c33a5c354`. The workflow saves the complete detailed JSON.

Local focused verification: **29 tests passed** across the existing Phase 3 suite and the new provider-accounting/sequential suites. This is software verification, not strategy qualification.

Reproduction after restoring the two artifact JSON files beneath `ARTIFACT_DIRECTORY`:

```bash
node --import tsx --test tests/operations/phase3ForexGold.test.ts tests/operations/phase3ProviderAccounting.test.ts tests/operations/phase3SequentialReplay.test.ts
node --import tsx scripts/research/phase3/sequential-shortlist.ts ARTIFACT_DIRECTORY sequential-v2.json
```

## Mode-specific objectives and work

The active work is Forex/Gold Phase 3. Prior accepted Crypto decisions remain separate.

| Mode | Objective to measure | Design direction | Required account result |
| --- | --- | --- | --- |
| Personal Standard | Stable positive expectancy at the configured risk | Preserve the fixed-exit Gold control; add a candidate only for useful incremental contribution | Continuous net equity, losing periods, drawdown, margin and actual fills |
| Personal Aggressive | 30% monthly research objective and doubling within 90 days; desired 2–3 independent opportunities/day | Gold control plus distinct session and cross-currency opportunities; select the portfolio before sizing it | Rolling monthly/90-day distribution and probability of target attainment inside the owner's risk envelope |
| Gold Turbo | Repeatable positive net basket expectancy with rapid protected execution | Treat one basket as one decision; derive entry selection independently from child-order mechanics | Bid/ask and latency-aware basket outcomes, total risk, recovery, protection and exit behavior |
| Prop Evaluation | Strong eventual completion, aiming for a majority around the requested 30-day horizon | Select and size separately for Phase 1 and Phase 2; account for opportunity competition and reset rules | Sequential completion time, all failed/unresolved starts, internal stops and firm-floor evidence |
| Prop Funded | +5% internal cycle objective followed by review/harvest when eligible | Choose for recurring retained profit and survival across withdrawals | Consecutive cycles, eligibility, actual withdrawal debit, carried risk cushion, next-cycle behavior |
| Prop Instant | +3% internal objective or explicitly configured provider objective | Optimize for trailing cushion and consistency; keep eligibility separate | Target reached, reward eligible, withdrawal effect, next-cycle survival |
| Signal reuse | Existing agreed channel objectives remain independently scored | Reuse an entry only if subscriber arrival, expiry and intended exits remain viable | Delivered/filled signals, delay, net win rate, payoff and zero-signal days |

A 30% monthly goal remains aggressive even if it is the owner's minimum acceptable product. No result below it is silently relabeled as meeting it. No monthly goal is represented as a guaranteed return.

The useful arithmetic diagnostic is:
`expected arithmetic return ≈ independent decisions × net expectancy in R × risk per decision`.
For example, 60 decisions at 0.25R net and 2% risk gives an approximate 30% arithmetic expectation, before compounding, correlation and path-dependent stops. This is an illustration, not evidence or a risk recommendation. Five children from one entry count as one decision.

## Declared candidate register

These are research seeds and have not yet been implemented or measured in HashiBot. Final numeric choices, data intervals, dependencies and trial IDs must be recorded before opening a fresh evaluation interval.

### F3_SESSION_NOISE_MOMENTUM_V1

**Mechanism:** abnormal directional movement relative to the normal distribution for that time of day.

At each completed M30 bar, compare the current session's move from its declared open with the same elapsed-time absolute moves over the preceding 14 complete sessions. Define upper/lower boundaries from those historical observations. An outside-band close can propose a directional entry on the next executable quote. No intrabar backfill is permitted. A boundary return or session end can exit; a hard initial broker stop and maximum holding horizon must be specified before the run.

Freeze London and New York session definitions separately, including DST. Count them as separate trials. Verify coverage of warmup and the current session. Do not substitute FX tick volume for exchange volume and call it the original paper's VWAP. The first adaptation uses explicit price boundaries, and its deviation from the source is recorded.

**Best initial fit:** Personal and Evaluation; possible Signal reuse after arrival-delay analysis.

**Novel input:** historical same-clock movement distribution. This differs from a rolling EMA, recent-price z-score, fixed opening range or channel.

**Evidence limit:** the original published application is SPY equities. Transfer to Gold/FX is unproven.

Sources:
- [Original author explanation](https://concretumgroup.com/exclusive-interview-with-carlo-zarattini-combining-quantitative-and-discretionary-trading/)
- [Original paper](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4824172)

### F3_FX_RELATIVE_MOMENTUM_V1

**Mechanism:** currencies with different relative strength supply opportunities beyond one Gold/USD direction.

Build synchronized closed H1 returns from eligible liquid currencies, normalizing base/quote direction correctly. Use a lagged volatility-scaled 24-hour strength score and require persistence across two completed updates. Prefer one directly quoted strongest-versus-weakest cross over multiple overlapping USD positions. Freeze the rank-gap threshold, stop geometry and horizon before the first evaluation. Missing observations block that decision; no future-filled or fabricated currency history.

Measure the candidate alone and after the Gold control occupies its permitted slots. Attribute displaced winners, net additions and shared currency exposure.

**Best initial fit:** Personal and a complementary Evaluation/Funded component.

**Novel input:** synchronized cross-currency relative information, rather than an isolated indicator on each chart.

**Evidence limit:** published currency-momentum evidence is at substantially longer horizons. The proposed H1 implementation is a new hypothesis, not a reproduction of a proven intraday bot.

Source: [BIS Working Paper 366 — Currency Momentum Strategies](https://www.bis.org/publications/working-paper-366-currency-momentum-strategies).

### F3_SLOW_TREND_BENCHMARK

A low-turnover time-series trend comparison is useful for separating a market-information problem from a turnover/cost problem. The directly supported reference uses a 12-month lookback and a one-month holding period. An H4 adaptation is a different hypothesis.

This is a benchmark and possible longer-horizon diversifier, not the promised solution to Turbo or a 30-day challenge. Restore eligible data where it already exists; do not initiate a large new download merely to reproduce a published factor.

Sources:
- [Original time-series momentum research](https://www.aqr.com/insights/research/journal-article/time-series-momentum)
- [Original authors' factor definition/data](https://www.aqr.com/Insights/Datasets/Time-Series-Momentum-Factors-Monthly)

### Families not reopened unchanged

| Family | Reason |
| --- | --- |
| M1 EMA/channel/z-score five-child baskets | Already failed transfer/cost screens; order splitting does not add an entry edge |
| Closed-M5 reclaim/basket variants | Already scored; require a new information set or a measured model defect before revisiting |
| Gold failed-reclaim complement | Failed the known November transfer |
| London-fix reversal | Already rejected in the registry; primary research also demonstrates strong cost dependence |
| Gold BLS continuation and hourly Crypto shock fade | Frozen prior failures |
| More leverage, earlier breakeven, or more child orders | Management/sizing changes, not new entry mechanisms; the measured fixed Gold exits remain the comparator |

Public evidence does not establish that searching enough indicator names must find a durable winner. [Backtest-overfitting research](https://escholarship.org/uc/item/4w1110bb) motivates recording every configuration and avoiding repeated optimization on a known transfer period. The [Bank of Canada fixing study](https://www.bankofcanada.ca/wp-content/uploads/2021/10/swp2021-48.pdf) illustrates a documented price pattern whose extractable return changes materially with costs.

## Research protocol

1. Reconcile existing data-use records and trial lineage before assigning dates. June–November already examined in prior studies are development diagnostics. Preserve existing reserved dates. Register warmup and label horizons too.
2. Set ordinary execution assumptions from the intended broker/account contract and measured quote-to-fill evidence where available. Keep observed spread, commission, slippage, swaps and delay as separate terms. Report adverse sensitivity separately. Do not lower costs to force a passing result.
3. Share native entry evaluation and chronological account-state logic between research and runtime. The repaired sequential model is a bounded diagnostic, not the final tick-equity account simulator.
4. Declare a small sensitivity neighborhood for each new mechanism before transfer. Log every trial. A new symbol/session/exit discovered after examining outcomes is another selection.
5. Compare baseline, candidate alone, and baseline plus candidate at matched account risk. More trades count only when their incremental net contribution and portfolio path help.
6. Score return distribution, expectancy, frequency and uncertainty together. A positive average across reused months does not certify a 5% monthly payout. A high win rate with poor payoff does not certify profitability.
7. Reproduce the frozen winner on untouched registered dates, then compare account-bound demo observations with modeled costs. Development wiring can proceed while performance evidence is being collected.
8. If a candidate fails, record whether information, costs, entry timing, portfolio displacement, provider rules or execution caused the failure. Revise only the identified mechanism; do not repeatedly tune the same transfer period.

## Engineering completion contract

The audit found Instant still unsupported in the operational preset/evidence path, the new provider helper always non-authorizing, and the legacy FTMO runtime default at 3%/continue despite the separate helper's 5% objective. Provider cards are not end-to-end support.

The next implementation must connect:

- Persisted mode, firm, program/stage, rule version, purchased account entitlements and reset calendar.
- Account-bound provider observation, native instrument contract, fills, equity, positions and reconciliation.
- The ordinary selection → scanner → authorization → dispatch → protection → monitoring → exit path.
- Funded/Instant target lock, reward-eligibility status, confirmed withdrawal, carried floor and next cycle.
- Authorized demo/live environment support through the established account controls. A blanket research-performance restriction is not a substitute for implementation, and removing one check alone is not implementation.

The visible status should independently show selection/routing readiness, broker-lifecycle verification and measured performance. Do not describe these as one generic “qualified/unqualified” state.

## Official provider sources checked on 12 December 2026

- [FTMO objectives](https://ftmo.com/en/trading-objectives/) and [Instant](https://ftmo.com/en/instant-account/)
- [FundedNext Stellar 2-Step](https://help.fundednext.com/en/articles/17255124-stellar-2-step-challenge)
- [FundedNext Stellar Instant, including withdrawal-floor examples](https://help.fundednext.com/en/articles/17253243-stellar-instant-account)
- [FundedNext Quick Strike](https://help.fundednext.com/en/articles/14702484-understanding-the-quick-strike-parameter-on-fundednext)
- [FundedNext EA eligibility](https://help.fundednext.com/en/articles/8020763-is-ea-allowed-in-fundednext)
- [FundedNext daily loss/reset clock](https://help.fundednext.com/en/articles/8019811-how-can-i-calculate-the-daily-loss-limit)

Current public EA rules impose account/platform entitlements and additional architecture restrictions. The helper's basic checks are not a provider approval. Actual signed terms, account type, add-ons, risk classification and history remain the source of runtime truth. This work does not purchase an account or send a message to a provider.

## Exact next-worker instructions

Start at the latest PR #296 head, read this receipt and both updated indexes, and preserve current Signal/Crypto work. Inspect the new CI results; fix only concrete failing checks. Do not rerun the unchanged basket searches or reacquire their price archives.

Proceed with mode/schema/provider-cycle integration and the two declared candidate families as separate workstreams. Reuse data and actual entry functions. Finish selection and execution plumbing as engineering work, and report strategy evidence against the same commercial goals without inventing a guarantee or silently reducing the goal. Do not request again the development authorization already provided. Report new measured results and remaining integration blockers explicitly.

