# Forex and metals VIP standalone results

**Keep the combined VIP channel in research.** Seven distinct mechanisms were tested. None demonstrated both the required economics and a material, repeatable contribution to four to five daily actionable signals. The earlier three-Gold and static combined comparators remain available. No new strategy or adaptive selector entered the customer catalogue. Private delivery and independent commercial qualification remain open.

## Product feasibility

A directional-change strategy on four liquid currency pairs and Gold found 36 confirmations across ten weekdays on existing dealer bars. The two-hour per-symbol lock and cross-instrument exposure grouping left 30 eligible signals. At five-minute subscriber arrival, 23 filled, 9 won, PF was 0.83 and net return was −2.02R. Two days reached four fills. Stressed five-minute return was −5.15R on 22 fills. Stressed fifteen-minute return was −3.77R on 19 fills, with six consecutive losses. No individual instrument earned the predeclared June replay. This terminated the study after ten days. [Count before pricing](directional-feasibility-counts.json) · [Realized outcomes by instrument and delay](directional-feasibility-results.json)

The weekly currency-momentum screen produced 223 five-minute fills in 146 weekdays across seven separate USD legs before joint exposure limits. AUDUSD supplied the strongest aggregate delayed result. Its 32 wins from 55 fills and five profitable months out of eight produced PF 1.44. Autumn and spring both lost under stress. In the next 37 weekdays, July–August, AUDUSD had 3 wins from 11 fills, PF 0.63 and six consecutive losses. Both months lost at both stressed delays. The transfer reused its two cached dealer archives and fetched nine weekly seven-currency vintages totaling 20,970 bytes. The proposed two-year AUD acquisition ended before any annual AUD data was requested. [All seven currencies and weekly uncertainty](momentum-results.json) · [AUD transfer](aud-transfer-results.json) · [Product scope](PRODUCT-SCREEN.md)

## Standalone comparisons

Base uses five-minute subscriber arrival, executable BID/ASK prices, commission and slippage. Stressed columns are cumulative net multiples of the initial stop distance. Each row has its own date and fill denominator. The ordered path receipts also contain zero- and fifteen-minute base arrivals, rejected entries, fixed entries/stops/targets, time exits and exposure groupings where applicable.

| Mechanism and period | Weekdays | Base wins / fills | Base PF | 5m stress, R | 15m stress, R |
|---|---:|---:|---:|---:|---:|
| Intraday directional changes, grouped feasibility | 10 | 9 / 23 | 0.83 | −5.15 | −3.77 |
| AUDUSD weekly currency momentum, initial | 146 | 32 / 55 | 1.44 | +2.23 | +2.66 |
| AUDUSD unchanged, July–August | 37 | 3 / 11 | 0.63 | −1.96 | −1.99 |
| GBPUSD daily narrow-range breakout, initial | 73 | 3 / 4 | 3.40 | +2.08 | +2.32 |
| GBPUSD unchanged, March–June | 73 | 6 / 10 | 0.98 | −1.19 | −0.71 |
| Three-pair FX narrow-range breakout, grouped | 73 | 7 / 17 | 1.16 | −0.90 | −0.72 |
| Gold narrow-range breakout | 73 | 1 / 4 | 0.05 | −2.48 | −1.68 |
| EURUSD attraction to disclosed same-day option strikes | 73 | 7 / 18 | 1.16 | −1.97 | −0.96 |
| AUDJPY response to the CFE volatility curve | 73 | 5 / 13 | 0.81 | −1.77 | −2.72 |
| USDCAD response to oil-inventory news | 146 | 3 / 11 | 0.29 | −5.49 | −3.46 |
| USDCAD reflected control, initial | 146 | 7 / 11 | 2.71 | +2.43 | +0.87 |
| USDCAD reflected control frozen before 2023–24 replay | 508 | 11 / 27 | 0.40 | −11.99 | −6.07 |
| Gold adjustment to published real yields | 146 | 1 / 3 | 0.64 | −0.59 | −0.45 |

The EURUSD narrow-range sleeve separately had PF 1.98 on nine fills and lost 0.53R at fifteen-minute stress. The Gold real-yield reflection had PF 1.90 on three fills, with no fills in two blocks. Those observations are preserved for future mode-specific evaluation. The receipts include all matched controls, monthly settlements, drawdown and losing streaks. [Initial mechanisms](standalone-results.json) · [Sterling and petroleum follow-up](followup-results.json) · [Two-year oil transfer](oil-transfer-results.json) · [Gold real yields](yield-results.json)

## Reproduce and continue

From the repository root, Python 3.12 with pandas and NumPy can verify 7 scorecards, 24 ordered path files, 768 primary and control confirmations and 3,559 settled delay scenarios offline. Cases at different delays and controls share source opportunities. All 156 files covered by the preceding continuation manifest were checked. The input manifests identify the dealer archives and the original public editions. Winter DTCC reports encoded the package flag in uppercase. The corrected reader recovered seven winter confirmations. One December 2023 EIA table failed its own stock-change arithmetic, so dependent releases were ineligible. CFE dated settlements lack an independently verified original publication timestamp. [Original decisions](PROTOCOL.md) · [Transfer design](FOLLOWUP.md) · [Yield and oil protocols](MACRO-TRANSFER.md) · [Currency momentum](CURRENCY-MOMENTUM.md)

```sh
C=scripts/research/commercial-c
python "$C/verify_standalone.py"
python "$C/test_standalone.py" -v
python "$C/test_replay.py" -v
```

To reproduce the final feasibility test in a scratch checkout, restore the required archives from the committed input manifests first. The source programs validate their hashes. For January run `python "$C/directional_screen.py" count feasibility`, then `price feasibility` and `grade feasibility` on the same program. The AUD commands are `python "$C/aud_transfer.py" sources`, then `price` and `grade`. Earlier receipts carry their scoring-revision source hashes, which the offline verifier checks directly against Git.

The next product checkpoint is one small, authorized, timestamped GC or Euro FX venue sample matched to the dealer feed during liquid hours. Measure the number of independent opportunities, fixed-cost room and survival at five and fifteen minutes before expanding its history. The venue archive requires authorized access. For connected shadow evidence, use the existing private observer with an owner-feed calendar and a dated capture. All study dates here are development dates. The Mission F holdout remains sealed. [Private observer and exact command](../commercial-C-20261210/HANDOFF.md#private-observation-checkpoint)

