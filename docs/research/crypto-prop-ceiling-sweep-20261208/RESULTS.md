# CFT evaluation ceiling sweep

**Cell 47 qualifies for the preview preset.** It passed **10/20** compared with the pinned Sprint-Only floor of **9/20**, and doubled sub-30-day completions from **2 to 4**. All ten passed accounts received a modeled Funded payout and none breached a modeled firm rule. One later stopped at the stricter internal static guard. The median was **39.81 days**, up from **39.25 days**. No configuration with at least ten passes met the under-32-day median target.

## Leaderboard

Risk pairs are Phase 1 / Phase 2. Ranking uses full passes, sub-30-day completions, then the passing median. Cell 13 is the pinned Sprint-Only floor.

| Rank | Cell | Base risk | Sprint trigger | Sprint risk | Evaluation C6 | Full passes | Under 30 days | Median days | Paying passed accounts | Post-pass firm breaches |
|---:|---:|---|---:|---|---|---:|---:|---:|---:|---:|
| 1 | 47 | 1.65% / 1.45% | +2.00% | 2.20% / 1.95% | Baseline | 10/20 | 4 | 39.81 | 10/10 | 0 |
| 2 | 1 | 1.35% / 1.20% | +1.50% | 1.85% / 1.65% | Baseline | 10/20 | 2 | 47.19 | 9/10 | 0 |
| 3 | 7 | 1.35% / 1.20% | +2.00% | 1.85% / 1.65% | Baseline | 10/20 | 2 | 47.19 | 9/10 | 0 |
| 4 | 13 | 1.35% / 1.20% | +2.50% | 1.85% / 1.65% | Baseline | 9/20 | 2 | 39.25 | 8/9 | 0 |
| 5 | 3 | 1.35% / 1.20% | +1.50% | 2.00% / 1.80% | Baseline | 9/20 | 2 | 39.88 | 8/9 | 0 |

## Locked year split

The matched cohorts below follow each started account through the shared archive end. The independent training nomination instead uses **only outcomes visible through 2025**, censoring passes, breaches and withdrawals after December 31. Cell 47 ranked first on those evaluation results, with 5/12 full passes and three under 30 days. The 2026 cohort below was then used to check that nomination. Training-only payout observations were right-censored, so full-path payout eligibility is assessed separately.

| Starts | Sprint-Only floor | Cell 47 | Under 30 days, floor → 47 | Median days, floor → 47 | Paying accounts, floor → 47 |
|---|---:|---:|---:|---:|---:|
| 2025 | 4/12 | 5/12 | 2 → 3 | 24.56 → 16.63 | 4/4 → 5/5 |
| 2026 | 5/8 | 5/8 | 0 → 1 | 54.50 → 51.88 | 4/5 → 5/5 |

The held-out 2026 cohort matched the prior pass count and improved early passes and payout conversion. The global median remains above target, and the cohorts overlap. Treat these as replay results rather than a forecast of independent future starts.

## Registry and reproducibility

| Profile | Base Phase 1 / 2 | Sprint Phase 1 / 2 | Trigger |
|---|---|---|---:|
| CFT | 1.65% / 1.45% | 2.20% / 1.95% | +2.00% |
| Hyro | 1.65% / 1.45% | 2.20% / 1.95% | +2.00% |
| Bright | 1.34% / 1.20% | 1.72% / 1.53% | +2.00% |

Hyro and Bright scale their prior values by the CFT winning-to-floor ratio for each matching tier and stage, rounded down to one basis point. Only CFT was swept. The existing provider guards remain in force, including the CFT −3.8% daily guard with the same hourly model. An hourly guard may still overshoot under gaps. The promotion used the required count, aggregate payout and firm-breach gates, plus at least the floor's pass count in each year. The 32-day median was scored as the stated speed target.

The sweep evaluated exactly **54** cells and matched all **790** market inputs. The floor path reproduced the 8ff3795 Sprint-Only receipt, including its **8/9** payout conversion. The test also reproduced all 23 standalone Funded accounts and the continuous Funded account, even with the stricter *evaluation* C6 filter selected. Configured Funded risk, throttle, cooldown, protection and payout parameters are preserved.

Reproduce with `python3 scripts/research/mission1/crypto_prop_ceiling_sweep.py`. The [compressed receipt](receipt.json.gz) includes the entire ranked grid, cohort outcomes and censored training data. [Operator presets and contract notes](../../../v2/execution/prop-multi/README.md)
