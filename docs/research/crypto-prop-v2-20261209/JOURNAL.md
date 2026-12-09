# Experiment journal

The campaign uses the CFT $25k pinned tape and C1/C2/C6. Every matched arm uses Cell 47 V1 as the parent unless its row names another parent. Settings and complete outcomes are embedded in the corresponding compressed receipt. Each matched receipt records all original input hashes. The [frozen validation manifest](FROZEN_VALIDATION.json) was committed at `460140ee96e8e44cf56b243d16d7ea52d950076f`. Git history records the final runner and retained outputs. [Original hypotheses and settings](INITIAL_PROTOCOL.md)

| ID | Measured bottleneck and change | Outcome and decision |
|---|---|---|
| V1 | Local reproduction using all 790 exact inputs | All 20 evaluation outcome signatures and 24 complete compact Funded records matched. Retain as control. |
| E1 / E4 / Eval_V2 | Conflicts, hourly opening exits and cost-buffered remaining-target sizing | E1 and Eval_V2 fell to 7/20. Opening check matched V1. E4 sizing introduced a daily breach and lost a paying path. Retire these settings. |
| F2 / F4 / Funded_V2 / Combined_V2 | Avoid monthly giveback, increase protected risk and reserve capital | Initial F2 reduced conversion. Reserve veto screened a payout. Higher protected risk and the full Funded stack terminated the continuous account. Retire the original combinations. |
| E-engine-risk | Conditional C1 and C2 net R was weak in selected stages. Apply 75% to C1 in Phase 1 and 80% to C2 in Phase 2. | 7/20 and one daily breach. Retire. |
| E-slot-risk | Second-position liability could exhaust day loss room. Size against remaining guard headroom after current stop liability. | 9/20, no added firm breaches. Retire as a pass-rate improvement. |
| E-engine-order | E1 replaced mostly same-engine signals. Preserve engine and asset-category ordering, rank within ties by relative entry friction. | 9/20, 8/9 conversion and four funded guard stops. Retain deterministic ordering. |
| E-phase2-c6-target | Some C6 trades reversed between +1R and the fixed target. Test 1.15R in Phase 2. | 8/20 and 7/8 conversion. Reject shorter target. |
| E-daily-pause | Pinned replay could admit after the modeled daily flatten. Check the paused state before admission. | 7/20 and six unpassed accounts remained open at cutoff. Establish replay-to-runtime sensitivity. |
| F-roll-checked | Initial F2 could flatten before payout validation. Preserve the two peak arms and preflight liquidation cash, reserve and debit. | 14 standalone, five continuous payouts, $2,443.32 cash and full pinned conversion. Continue to waiting-period and execution checks. |
| F-roll-established | Early path divergence plausibly drove first-payout losses. Begin the revised rolling policy only after the first ordinary payout. | V1 metrics on the continuous path and first payout. No incremental value. |
| F-early-harvest | Several continuous peaks escaped month-end capture. Take eligible +2% monthly gains immediately. | 15 standalone months, continuous static stop. Reject. |
| F-reserve-cap | Initial full debit rejection screened a V1 payout. Cap at remaining room above the 1.5% reserve when at least 1.5% of starting capital remains withdrawable. | Restored the third payment. Continuous cash fell $61.28 and equity increased $76.60. Retain only as a reserve trade-off sensitivity pending provider partial-debit confirmation. |
| F-protected-28 | Initial risk and reference changed together. Raise only protected risk to 0.28%. | Continuous static stop, four post-pass stops, 8/10 conversion. Reject the risk increase. |
| F-protected-peak | Isolate peak-based trigger and recovery at unchanged 0.25% protected risk. | Continuous static stop and $879.46 cash. Reject reference switch. |
| F-partial-c1-c6 | C1 and C6 gave back favorable excursions. Close 30% at +1R; retain the original stop and final target. | 9 standalone; continuous cash $1,543.11. Reject the trade-off. |
| F-engine-risk | Reduce C1/C6 allocation to 75% with unchanged C2 and protected policy. | Two continuous payouts and $1,014.96 cash. Reject. |
| E-phase1-c2-priority | C2 had the strongest Phase 1 matched net R. Give it initial arbitration priority. | No aggregate lifecycle change. Keep V1 simplicity. |
| E-phase2-c2-partial | More booked profit from C2’s first target could help Phase 2. Close 65% at +1.5R. | 9/20 with two funded stops. Reject. |
| E-phase1-stalled-c1 | C1 occupied slots for roughly 56h on average and had negative Phase 1 net R. Exit at the open after 72h when still at or below +0.15R. | 9/20 and six within 30 days. Fresh 2/3 and one firm daily breach. Reject as promotion. |
| F-roll-reserve | Test capped debit with F-roll-checked as parent. | Reserve did not bind the measured continuous outcome. Drop complexity. |
| F-roll-eligibility / V1-eligibility | Apply 15 distinct UTC entry days or 30 calendar days between fund activation or previous debit and the next modeled debit. | Rolling 2 paying months and $868.83 vs matched V1 3/$1,849.13. Waiting-period sensitivity failed the rolling commercial gate. |
| Hybrid-stall-roll | Combine the refined duration challenger with the best raw Funded harvest. | 9/20, and inherits the rolling qualification failure. Reject. |
| Frozen 2024 | Three non-overlapping 90d Evaluation starts, nine standalone and one continuous funded window. Candidate rules frozen before data retrieval. | Raw rolling improved historical cash, waiting-aware results were mixed across periods, Evaluation challenger had a daily breach. No robust candidate. |
| Stress and dependence | Separate and combined market frictions; repeat cash flows in six-month blocks. | Both combined stresses stopped the shortlisted continuous Funded paths. Sparse sample and substantial calendar dependence. No release. |

The revision process stopped after the strongest raw replay candidate failed modeled eligibility on the full pinned lifecycle and failed survival under both combined stresses. The refined Evaluation tests span admission, risk, exit timing and reward sizing; none improved the pass count. Further threshold fitting on these already inspected starts would not remedy the execution evidence. A future qualification requires measured provider quotes and rules, and a larger sealed chronological partition.

## Receipt index

- [Initial V2](initial-receipt.json.gz), [first refinement batch](refinement-receipt.json.gz), and [follow-up ablations](iteration2-receipt.json.gz)
- [Frozen shortlist matched benchmark](shortlist-receipt.json.gz) and [frozen 2024 results](fresh-receipt.json.gz)
- [Combined execution stress](stress-receipt.json.gz) and [individual stress ablations](stress-ablations-receipt.json.gz)
