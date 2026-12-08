# CFT evaluation equity-ramp A/B

The full ramp completed **5/20** evaluations at a **35.00-day median**, compared with **9/20** at **45.21 days** in 63c2865. The faster median is conditional on passing. Two cohorts completed in under 30 days, compared with three in the control.

| Metric | 63c2865 control | Full equity ramp |
|---|---:|---:|
| Phase 1 passes | 15/20 | 13/20 |
| Full passes | 9/20 | 5/20 |
| Median time to full pass | 45.21 days | 35.00 days |
| Full passes in under 30 days | 3/20 | 2/20 |
| Full passes through day 90 | 8/20 | 5/20 |
| Evaluation static guard stops | 10 | 13 |
| Evaluation daily firm breaches | 1 | 1 |
| Active evaluations at archive end | 0 | 1 |
| Post-pass modeled firm breaches | 0/9 | 0/5 |
| Post-pass internal static guard stops | 1/9 | 0/5 |
| Passing cohorts that received modeled cash | 9/9 | 5/5 |

All 790 archive descriptors and all 20 fixed-risk control paths match 63c2865. The 23 standalone Funded paths and the continuous 23-month path match field-for-field. Eight standalone months paid and the continuous path made three modeled withdrawals totaling $1,849.13 at the 80% share or $2,080.27 at the 90% share. New evaluation cohorts can pass at different dates and inherit a different Funded market window under the same Funded rules.

## Matched component controls

| Evaluation sizing | Full passes | Median full pass | Under 30 days |
|---|---:|---:|---:|
| Fixed control | 9/20 | 45.21 days | 3/20 |
| Sprint only | 9/20 | 39.25 days | 2/20 |
| Defense with cooldown only | 7/20 | 34.08 days | 3/20 |
| Full ramp | 5/20 | 35.00 days | 2/20 |

The sprint-only control retained the same total completion count and reached nine completions by day 90, up from eight in the fixed control. It still yielded fewer sub-30-day completions. The full ramp opened 605 evaluation entries in the defense tier, 409 at baseline, and 76 in sprint. It triggered 75 evaluation cooldowns and rejected 537 otherwise considered entries during cooldown; counts aggregate overlapping cohorts.

The defense size applies at −3.0% or below. Between −3.0% and +2.5%, sizing returns to baseline, while a triggered defense cooldown remains armed until marked equity exceeds −1.5%. The replay updates cooldown state on observed opening or closing equity and checks equity before new entries. Partial closes are aggregated into one net position outcome. Stage transitions reset the evaluation tier and cooldown. The CFT provider daily-loss timestamp retains the prior hourly proxy.

The results support retaining the fixed tier as the completion benchmark and keeping the sprint-only variant as a separate research candidate. No profile was activated on a broker.

Reproduce with `python3 scripts/research/mission1/crypto_prop_equity_ramp_replay.py`. The compressed [A/B receipt](receipt.json.gz) includes all evaluation paths, both component controls, and the unchanged Funded paths. [Operator and Bright contract notes](../../../v2/execution/prop-multi/README.md)
