# Standalone strategies for the $25,000 Crypto Prop Evaluation

**The two retained strategies completed zero challenges within 30 days on 153 staggered purchases, at either cost schedule.** Both made money on their own in each of three historical periods. Combining them improved eventual completions, but a typical benchmark account entered only three trades in its first 30 days. The earlier median was two. At those frequencies the combined 13R hurdle would require about 4.3R or 6.5R net per trade, even before accounting for the Phase 2 restart. Keep the BNB trend and launch short for longer-horizon research. Cell 47 V1 remains the Evaluation control. [Benchmark purchase paths](account-benchmark.json.gz) · [Earlier purchase paths](account-prior.json.gz) · [Existing control and adaptive results](../crypto-prop-evaluation-20261210/README.md)

## Profitable standalone trades

One R is $250 of intended initial stop risk. Each cell gives base and adverse net R, followed by the number of adverse fills. The discovery year is 2025. Transfers use January–September 2024 and January–October 2026. All three calendars are development data. Every positive family or individual contract from discovery was frozen for transfer, including low-frequency trades.

| Strategy | 2024 base / adverse (trades) | 2025 base / adverse (trades) | 2026 base / adverse (trades) |
|---|---:|---:|---:|
| BNB 55-day breakout, 20-day trailing exit | +7.74 / +5.69 (5) | +3.53 / +2.98 (6) | +3.00 / +2.77 (8) |
| Short a liquid new perpetual 24 hours after listing when cash trading already existed | +9.26 / +4.29 (37) | +5.80 / +2.95 (49) | +1.06 / +0.69 (7) |
| Short a launch after third-day price and turnover both fade | −0.40 / +0.25 (38) | +34.12 / +21.99 (108) | +1.63 / +0.59 (16) |

Removing the best month made **each of the first two strategies negative in each period**. Extending the frozen BNB breakout through January 2021–September 2023 earned +66.68R adverse on 20 trades. One 2021 winner earned +73.13R. The same-clock long comparison earned +63.58R, and separate 2022 and 2023 starts lost 1.02R and 3.83R. The BNB implementation remains available for trend research. [Frozen entry and exit](SLOW_AND_RATES.md) · [Older trade ledger](bnb-history.json.gz)

The launch short's same-clock, same-direction BTC comparison earned −5.68R, −5.88R and +1.51R adverse in 2024, 2025 and 2026 respectively. The launch census included discontinued contract IDs. Independent cash witnesses and exchange archives covered 73 of 75, 158 of 242 and 37 of 285 catalog entries. Ticker matching and the research lot grid still require instrument-level confirmation. Both cost runs of the outstanding OUSDT position reconciled after restoring the exchange's June 29 daily mark archive. The fading-demand variant is retained as mixed evidence. [Launch protocol](LISTINGS.md) · [Discovery ledger](listings-train.json.gz) · [Earlier transfer](listings-prior.json.gz) · [Later transfer](listings-internal.json.gz) · [Resolved funding and final scores](listings-internal-completed.json.gz)

## Shared account and commercial fit

The same $25,000 account can hold one BNB trend and one launch short at their original $250 risk. It reserves stop risk, accounts for partial execution and observed funding, monitors floating equity, liquidates at the 8% and 5% thresholds and resets capital for Phase 2. Fresh purchases consider every raw signal available to that account. Counts include every purchase, including failures and positions still unresolved at the research cutoff. Every-five-day starts overlap. [Fixed comparison](PRODUCT_FIT.md) · [Account implementation](../../../scripts/research/evaluation_followup/standalone_account.py)

| Completed both phases at any time | Benchmark base / adverse, 116 starts | Earlier base / adverse, 37 starts |
|---|---:|---:|
| BNB alone | 10 / 1 | 0 / 0 |
| Launch short alone | 0 / 0 | 0 / 0 |
| Both | 23 / 4 | 11 / 11 |

Under base costs the combined strategy reached Phase 1 by day 30 on only three benchmark and nine earlier starts. Its eventual completions took a median 528.5 days and 127.0 days respectively. All twelve arm, period and cost combinations recorded zero modeled terminal drawdown failures. The combined base cases ended with 93 and 26 unresolved purchases. Risk checks use quarter-hour traded ranges and observable hourly marks, plus the stricter quarter-endpoint balance bracketing 00:05 UTC. The launch fills use a 0.5% participation ceiling and stressed 35 bps slippage and 7.5 bps fees per side, with 25 extra bps on stops. Provider quotes, exact 00:05 marks, real symbol eligibility, contract grids and permission for the marketed strategy are outstanding. [Provider terms and rule evaluations](../commercial-foundation/PROVIDERS.md)

## Screens stopped before portfolio construction

| Method | Outcome after adverse costs |
|---|---|
| Four-hour Wyckoff spring and test, half-hour auction return and value migration | Discovery totals −71.57R, −54.12R and −57.86R. SUI migration stayed positive under adversity on both transfers but lost 1.57R at later base costs. The three nominated value-return contracts lost in both transfers. [Rules](PROTOCOL.md) · [Discovery](train.json.gz) |
| Pre-FOMC premium and US real-yield shocks | ETH pre-FOMC earned +0.15R in discovery and lost on both transfers. Real-rate BTC/ETH earned +1.09R discovery and +0.86R later but −0.93R earlier. Weekly decisions use their historical ALFRED editions. [Earlier event transfer](prior.json.gz) · [Earlier yields transfer](slow-prior.json.gz) |
| Actual dated-future convergence and outright high-premium shorts | The spread earned $176.33 on two discovery trades and lost $630.50 earlier and $33.84 later. The outright threshold produced zero discovery trades. [Costs, capacity and settlement](CARRY.md) · [Discovery fills](carry-train.json.gz) |
| Point-and-figure breakouts, breadth thrust and volume-clock breakout | The discovery pools lost 27.36R, 10.66R and 84.81R. SOL volume breakouts earned +2.72R in discovery and lost 29.43R earlier and 41.14R later. Every nominated price-column contract lost in at least one transfer. [Rules](EVENT_CLOCKS.md) · [Earlier](clocks-prior.json.gz) · [Later](clocks-internal.json.gz) |
| Sustained new-listing demand | Longs lost 3.38R in 14 discovery trades. [Launch trades](listings-train.json.gz) |
| BTC and ETH New York benchmark-fixing reversal | The inexpensive pilot covered 38 sessions. BTC produced ten trades and −5.92R, ETH nine and −1.14R. Both lost at base costs. Even choosing the best six-hour price in hindsight and allowing prices beyond a stopped position, the two-month adverse-entry excursions totaled only 7.56R on BTC and 12.71R on ETH before exit costs. The pilot stopped here. [Pilot](fixing-pilot.json.gz) |

## Reproduction and continuation checkpoint

Verify the three evidence packages offline from the repository root. To regenerate account paths, use Python 3.12, NumPy 2.3.5, pandas 2.2.3 and the clean simulator sibling at `27882fb1b8929f4023f6f4feaf0505b2bef53c18`. Restore the pinned hourly archives with the existing Mission A commands first. With exchange archives restored, add `--cached-archives` to the standalone verifier to hash the raw bytes as well. Generation scripts restore missing source archives by checksum. Existing bounded launch censuses preserve the historical catalog snapshot. [Environment and archive restoration](../crypto-prop-evaluation-20261210/CHECKPOINT.md) · [Evidence checksums](SHA256SUMS)

```sh
runner=scripts/research/evaluation_followup
python scripts/research/commercial_a/verify_evidence.py
python "$runner/verify_followup.py"
python "$runner/verify_standalone.py"
python -m unittest discover -s "$runner" -p 'test_*.py'
python "$runner/standalone_account.py" --window benchmark
python "$runner/standalone_account.py" --window prior
```

The standalone replay entry points are `standalone.py`, `slow_and_rates.py`, `carry.py`, `event_clocks.py` and `listing_study.py`, each taking `--window train`, then `--window prior` and `--window internal`. `bnb_history.py` extends only the frozen BNB contract. `listing_marks.py` prices the pending settlement. `fixing.py --window pilot` reproduces the early rejection.

**Next commercial checkpoint.** The two profitable implementations and their joint account test are complete. Resume from the verified purchase receipts on PR 288. For a new provider-eligible, short-duration entry, count tradable first-month opportunities on the existing BTC/ETH/SOL quarter-hour tape before acquiring another dataset. Estimate the required net R per opportunity against the 13R two-phase hurdle at the fixed $250 budget. Carry a positive, sufficiently frequent pilot into frozen cross-period and identical-purchase comparisons. The current product decision is to keep the native control in offline preview. Mission F retains sealed confirmation. [Native operator runbook](../../../v2/execution/prop-multi/README.md#local-cft-evaluation-lifecycle)
