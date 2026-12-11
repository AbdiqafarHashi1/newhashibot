# Channel qualification scorecard

Each row uses newly selected identities assigned to the Nairobi date of confirmation. A fill requires executable entry and a resolved exit in these portfolio samples. Historical reference delay starts at confirmation. The clock for real Telegram receipt remains unobserved. All weekdays in the declared scoring interval count, including losses, partial coverage, and holidays with quotes. The active core window has 120 five-minute buckets from 07:00 through 17:00 London time. The selected scope has 12 FX pairs and Gold.

## Frequency

| Period | Stage | Weekdays | Partial | Events | Avg/day | Median/day | ≥4 days | ≥5 days | Zero days | Max zero streak |
|---|---|---|---|---|---|---|---|---|---|---|
| Feb–Mar development | selected | 37 | 2 | 221 | 5.97 | 6 | 89.2% | 81.1% | 0 | 0 |
| Feb–Mar development | 5m filled | 37 | 2 | 150 | 4.05 | 4 | 54.1% | 40.5% | 1 | 1 |
| Feb–Mar development | 15m filled | 37 | 2 | 101 | 2.73 | 2 | 27.0% | 18.9% | 3 | 1 |
| September selection | selected | 16 | 0 | 97 | 6.06 | 6 | 100.0% | 75.0% | 0 | 0 |
| September selection | 5m filled | 16 | 0 | 57 | 3.56 | 4 | 56.2% | 25.0% | 0 | 0 |
| September selection | 15m filled | 16 | 0 | 37 | 2.31 | 2 | 25.0% | 6.2% | 1 | 1 |
| October review | selected | 21 | 0 | 125 | 5.95 | 6 | 90.5% | 81.0% | 0 | 0 |
| October review | 5m filled | 21 | 0 | 79 | 3.76 | 4 | 57.1% | 38.1% | 0 | 0 |
| October review | 15m filled | 21 | 0 | 57 | 2.71 | 2 | 33.3% | 14.3% | 3 | 1 |
| Apr–May transfer | selected | 38 | 0 | 265 | 6.97 | 7 | 100.0% | 94.7% | 0 | 0 |
| Apr–May transfer | 5m filled | 38 | 0 | 159 | 4.18 | 4 | 63.2% | 39.5% | 0 | 0 |
| Apr–May transfer | 15m filled | 38 | 0 | 105 | 2.76 | 3 | 28.9% | 7.9% | 0 | 0 |
| July additional transfer | selected | 20 | 0 | 125 | 6.25 | 6 | 100.0% | 80.0% | 0 | 0 |
| July additional transfer | 5m filled | 20 | 0 | 86 | 4.30 | 4 | 75.0% | 40.0% | 0 | 0 |
| July additional transfer | 15m filled | 20 | 0 | 52 | 2.60 | 2 | 25.0% | 5.0% | 0 | 0 |

March 30 and 31 had incomplete core-window coverage on at least one eligible instrument. Among the 35 complete development days, there were 147 five-minute fills and zero inactive days. The tables retain all 37 dates. The only development zero-fill date occurred on a partial day. The full date and instrument counts are in qualification.json.

## Outcomes after costs

### Feb–Mar development

Execution uses bid/ask minute envelope, stop first.

| Arm | Fills | Win/loss/flat | Net win rate | Avg win R | Avg loss R | PF | R/fill | Total R |
|---|---|---|---|---|---|---|---|---|
| Immediate | 221 | 133/88/0 | 60.2% | 0.86 | -0.89 | 1.45 | 0.160 | 35.39 |
| 5m | 150 | 94/56/0 | 62.7% | 0.84 | -0.79 | 1.80 | 0.235 | 35.26 |
| 15m | 101 | 59/42/0 | 58.4% | 0.76 | -0.73 | 1.48 | 0.144 | 14.50 |
| 5m stress | 148 | 93/55/0 | 62.8% | 0.81 | -0.80 | 1.71 | 0.211 | 31.21 |
| 15m stress | 101 | 55/46/0 | 54.5% | 0.76 | -0.71 | 1.28 | 0.089 | 9.04 |

Five-minute arrival missed 32.1% of selections. Primary target reached on 79/150 fills (52.7%). The comparator exits the entire position at its primary target, stop or time limit. The secondary-target field is empty. Unresolved outcomes 0.

The five-day-block 95% interval for net wins is 56.9%–67.8%, for expectancy 0.093 to 0.384R, and for PF 1.27–2.66. Removing the best day leaves 29.37R. The receipt also reports three- and ten-day blocks.

### September selection

Execution uses bid/ask minute envelope, stop first.

| Arm | Fills | Win/loss/flat | Net win rate | Avg win R | Avg loss R | PF | R/fill | Total R |
|---|---|---|---|---|---|---|---|---|
| Immediate | 97 | 54/43/0 | 55.7% | 0.91 | -0.95 | 1.19 | 0.081 | 7.85 |
| 5m | 57 | 35/22/0 | 61.4% | 0.87 | -0.84 | 1.66 | 0.212 | 12.09 |
| 15m | 37 | 21/16/0 | 56.8% | 0.83 | -0.82 | 1.33 | 0.116 | 4.29 |
| 5m stress | 59 | 34/25/0 | 57.6% | 0.84 | -0.86 | 1.34 | 0.122 | 7.22 |
| 15m stress | 35 | 20/15/0 | 57.1% | 0.81 | -0.89 | 1.21 | 0.081 | 2.82 |

Five-minute arrival missed 41.2% of selections. Primary target reached on 29/57 fills (50.9%). The comparator exits the entire position at its primary target, stop or time limit. The secondary-target field is empty. Unresolved outcomes 0.

The five-day-block 95% interval for net wins is 52.0%–68.9%, for expectancy 0.058 to 0.342R, and for PF 1.15–2.22. Removing the best day leaves 6.75R. The receipt also reports three- and ten-day blocks.

### October review

Execution uses ordered Exness ticks.

| Arm | Fills | Win/loss/flat | Net win rate | Avg win R | Avg loss R | PF | R/fill | Total R |
|---|---|---|---|---|---|---|---|---|
| Immediate | 125 | 74/51/0 | 59.2% | 0.90 | -0.98 | 1.32 | 0.130 | 16.24 |
| 5m | 79 | 47/32/0 | 59.5% | 0.91 | -0.85 | 1.57 | 0.197 | 15.57 |
| 15m | 57 | 33/24/0 | 57.9% | 0.80 | -0.84 | 1.32 | 0.114 | 6.51 |
| 5m stress | 79 | 46/33/0 | 58.2% | 0.87 | -0.87 | 1.38 | 0.140 | 11.05 |
| 15m stress | 54 | 30/24/0 | 55.6% | 0.78 | -0.89 | 1.09 | 0.037 | 1.99 |

Five-minute arrival missed 36.8% of selections. Primary target reached on 34/79 fills (43.0%). The comparator exits the entire position at its primary target, stop or time limit. The secondary-target field is empty. Unresolved outcomes 0.

The five-day-block 95% interval for net wins is 53.9%–65.3%, for expectancy 0.091 to 0.312R, and for PF 1.23–2.05. Removing the best day leaves 11.10R. The receipt also reports three- and ten-day blocks.

### Apr–May transfer

Execution uses ordered Exness ticks.

| Arm | Fills | Win/loss/flat | Net win rate | Avg win R | Avg loss R | PF | R/fill | Total R |
|---|---|---|---|---|---|---|---|---|
| Immediate | 265 | 139/126/0 | 52.5% | 0.89 | -0.92 | 1.06 | 0.027 | 7.15 |
| 5m | 159 | 82/77/0 | 51.6% | 0.80 | -0.81 | 1.04 | 0.017 | 2.72 |
| 15m | 105 | 50/55/0 | 47.6% | 0.75 | -0.72 | 0.95 | -0.020 | -2.13 |
| 5m stress | 157 | 80/77/0 | 51.0% | 0.75 | -0.86 | 0.90 | -0.041 | -6.45 |
| 15m stress | 110 | 48/62/0 | 43.6% | 0.76 | -0.76 | 0.77 | -0.097 | -10.65 |

Five-minute arrival missed 40.0% of selections. Primary target reached on 59/159 fills (37.1%). The comparator exits the entire position at its primary target, stop or time limit. The secondary-target field is empty. Unresolved outcomes 0.

The five-day-block 95% interval for net wins is 44.6%–58.8%, for expectancy -0.090 to 0.118R, and for PF 0.80–1.36. Removing the best day leaves -0.73R. The receipt also reports three- and ten-day blocks.

### July additional transfer

Execution uses ordered Exness ticks.

| Arm | Fills | Win/loss/flat | Net win rate | Avg win R | Avg loss R | PF | R/fill | Total R |
|---|---|---|---|---|---|---|---|---|
| Immediate | 125 | 64/61/0 | 51.2% | 0.86 | -1.01 | 0.90 | -0.051 | -6.42 |
| 5m | 86 | 45/41/0 | 52.3% | 0.78 | -0.98 | 0.88 | -0.057 | -4.93 |
| 15m | 52 | 28/24/0 | 53.8% | 0.63 | -0.93 | 0.79 | -0.089 | -4.65 |
| 5m stress | 85 | 44/41/0 | 51.8% | 0.79 | -1.04 | 0.81 | -0.094 | -7.98 |
| 15m stress | 52 | 26/26/0 | 50.0% | 0.61 | -1.04 | 0.59 | -0.215 | -11.16 |

Five-minute arrival missed 31.2% of selections. Primary target reached on 35/86 fills (40.7%). The comparator exits the entire position at its primary target, stop or time limit. The secondary-target field is empty. Unresolved outcomes 0.

The five-day-block 95% interval for net wins is 39.2%–65.5%, for expectancy -0.298 to 0.172R, and for PF 0.52–1.53. Removing the best day leaves -8.72R. The receipt also reports three- and ten-day blocks.

## Frozen strategies and incremental contribution

Standalone applies the same exposure grouping within that strategy. Incremental counts and R compare the full portfolio to a replay excluding that strategy, with all competing opportunities ranked again. Individual increments can overlap.

### October review

| Strategy | Watches | Confirms | Selected alone | 5m fills | Fills/day | Net wins | PF | R/fill | Net R | Added selections | Added R |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Gold 15m dislocation | 101 | 44 | 41 | 29 | 1.38 | 62.1% | 1.25 | 0.084 | 2.42 | 20 | 3.66 |
| Gold 5m pullback | 348 | 62 | 46 | 19 | 0.90 | 42.1% | 0.59 | -0.232 | -4.40 | 30 | 1.29 |
| FX 60m pullback | 149 | 40 | 34 | 30 | 1.43 | 60.0% | 1.26 | 0.091 | 2.72 | 25 | 7.15 |
| Gold 5m band | 110 | 44 | 37 | 22 | 1.05 | 54.5% | 2.03 | 0.410 | 9.03 | 25 | 8.28 |


| Arm | Fills | Win/loss/flat | Net win rate | Avg win R | Avg loss R | PF | R/fill | Total R |
|---|---|---|---|---|---|---|---|---|
| FX only | 30 | 18/12/0 | 60.0% | 0.74 | -0.88 | 1.26 | 0.091 | 2.72 |
| Gold only | 56 | 31/25/0 | 55.4% | 0.98 | -0.87 | 1.39 | 0.150 | 8.42 |
| Silver only | 0 | 0/0/0 | — | — | — | — | — | 0.00 |
| Combined | 79 | 47/32/0 | 59.5% | 0.91 | -0.85 | 1.57 | 0.197 | 15.57 |


| Strategy alone | Delay in minutes | Fills | Net wins | PF | Net R |
|---|---|---|---|---|---|
| Gold 15m dislocation | 0 | 41 | 63.4% | 1.36 | 4.99 |
| Gold 15m dislocation | 15 | 20 | 55.0% | 0.86 | -1.06 |
| Gold 15m dislocation | 5_stress | 29 | 62.1% | 1.23 | 2.18 |
| Gold 15m dislocation | 15_stress | 20 | 55.0% | 0.84 | -1.23 |
| Gold 5m pullback | 0 | 46 | 54.3% | 0.84 | -3.50 |
| Gold 5m pullback | 15 | 10 | 40.0% | 0.44 | -3.16 |
| Gold 5m pullback | 5_stress | 19 | 42.1% | 0.57 | -4.75 |
| Gold 5m pullback | 15_stress | 10 | 40.0% | 0.42 | -3.31 |
| FX 60m pullback | 0 | 34 | 58.8% | 1.36 | 4.40 |
| FX 60m pullback | 15 | 25 | 52.0% | 1.25 | 2.31 |
| FX 60m pullback | 5_stress | 29 | 51.7% | 0.95 | -0.58 |
| FX 60m pullback | 15_stress | 21 | 47.6% | 0.83 | -1.66 |
| Gold 5m band | 0 | 37 | 43.2% | 1.13 | 2.69 |
| Gold 5m band | 15 | 13 | 53.8% | 1.92 | 4.40 |
| Gold 5m band | 5_stress | 22 | 54.5% | 1.96 | 8.59 |
| Gold 5m band | 15_stress | 13 | 53.8% | 1.84 | 4.15 |


### Apr–May transfer

| Strategy | Watches | Confirms | Selected alone | 5m fills | Fills/day | Net wins | PF | R/fill | Net R | Added selections | Added R |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Gold 15m dislocation | 185 | 90 | 79 | 54 | 1.42 | 57.4% | 1.00 | -0.001 | -0.07 | 34 | -3.94 |
| Gold 5m pullback | 659 | 144 | 108 | 55 | 1.45 | 61.8% | 1.37 | 0.128 | 7.03 | 53 | 5.63 |
| FX 60m pullback | 392 | 110 | 79 | 72 | 1.89 | 43.1% | 0.84 | -0.070 | -5.03 | 55 | -3.31 |
| Gold 5m band | 236 | 120 | 93 | 37 | 0.97 | 40.5% | 0.92 | -0.044 | -1.64 | 45 | 3.54 |


| Arm | Fills | Win/loss/flat | Net win rate | Avg win R | Avg loss R | PF | R/fill | Total R |
|---|---|---|---|---|---|---|---|---|
| FX only | 72 | 31/41/0 | 43.1% | 0.88 | -0.79 | 0.84 | -0.070 | -5.03 |
| Gold only | 106 | 60/46/0 | 56.6% | 0.76 | -0.86 | 1.15 | 0.057 | 6.03 |
| Silver only | 0 | 0/0/0 | — | — | — | — | — | 0.00 |
| Combined | 159 | 82/77/0 | 51.6% | 0.80 | -0.81 | 1.04 | 0.017 | 2.72 |


| Strategy alone | Delay in minutes | Fills | Net wins | PF | Net R |
|---|---|---|---|---|---|
| Gold 15m dislocation | 0 | 79 | 55.7% | 0.90 | -3.19 |
| Gold 15m dislocation | 15 | 46 | 54.3% | 0.79 | -3.51 |
| Gold 15m dislocation | 5_stress | 54 | 57.4% | 1.01 | 0.25 |
| Gold 15m dislocation | 15_stress | 46 | 54.3% | 0.77 | -3.81 |
| Gold 5m pullback | 0 | 108 | 58.3% | 1.00 | 0.08 |
| Gold 5m pullback | 15 | 25 | 60.0% | 1.27 | 2.44 |
| Gold 5m pullback | 5_stress | 55 | 61.8% | 1.33 | 6.38 |
| Gold 5m pullback | 15_stress | 26 | 61.5% | 1.36 | 3.25 |
| FX 60m pullback | 0 | 79 | 46.8% | 0.94 | -1.99 |
| FX 60m pullback | 15 | 53 | 41.5% | 0.75 | -5.64 |
| FX 60m pullback | 5_stress | 71 | 39.4% | 0.55 | -17.30 |
| FX 60m pullback | 15_stress | 56 | 30.4% | 0.43 | -17.69 |
| Gold 5m band | 0 | 93 | 44.1% | 1.09 | 4.79 |
| Gold 5m band | 15 | 25 | 44.0% | 1.14 | 1.71 |
| Gold 5m band | 5_stress | 37 | 40.5% | 0.90 | -2.19 |
| Gold 5m band | 15_stress | 25 | 44.0% | 1.11 | 1.35 |


### July additional transfer

| Strategy | Watches | Confirms | Selected alone | 5m fills | Fills/day | Net wins | PF | R/fill | Net R | Added selections | Added R |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Gold 15m dislocation | 93 | 42 | 40 | 31 | 1.55 | 51.6% | 0.93 | -0.031 | -0.97 | 14 | 9.17 |
| Gold 5m pullback | 323 | 63 | 47 | 28 | 1.40 | 50.0% | 0.78 | -0.111 | -3.11 | 24 | 8.20 |
| FX 60m pullback | 234 | 51 | 37 | 33 | 1.65 | 36.4% | 0.22 | -0.519 | -17.12 | 31 | -16.20 |
| Gold 5m band | 113 | 54 | 44 | 19 | 0.95 | 36.8% | 0.80 | -0.127 | -2.42 | 20 | 11.22 |


| Arm | Fills | Win/loss/flat | Net win rate | Avg win R | Avg loss R | PF | R/fill | Total R |
|---|---|---|---|---|---|---|---|---|
| FX only | 33 | 12/21/0 | 36.4% | 0.39 | -1.04 | 0.22 | -0.519 | -17.12 |
| Gold only | 57 | 35/22/0 | 61.4% | 0.91 | -0.93 | 1.55 | 0.198 | 11.27 |
| Silver only | 0 | 0/0/0 | — | — | — | — | — | 0.00 |
| Combined | 86 | 45/41/0 | 52.3% | 0.78 | -0.98 | 0.88 | -0.057 | -4.93 |


| Strategy alone | Delay in minutes | Fills | Net wins | PF | Net R |
|---|---|---|---|---|---|
| Gold 15m dislocation | 0 | 40 | 57.5% | 1.07 | 1.15 |
| Gold 15m dislocation | 15 | 20 | 60.0% | 1.19 | 1.45 |
| Gold 15m dislocation | 5_stress | 31 | 51.6% | 0.91 | -1.25 |
| Gold 15m dislocation | 15_stress | 20 | 60.0% | 1.17 | 1.27 |
| Gold 5m pullback | 0 | 47 | 53.2% | 0.80 | -4.37 |
| Gold 5m pullback | 15 | 13 | 61.5% | 1.21 | 1.06 |
| Gold 5m pullback | 5_stress | 28 | 50.0% | 0.75 | -3.53 |
| Gold 5m pullback | 15_stress | 13 | 61.5% | 1.18 | 0.90 |
| FX 60m pullback | 0 | 37 | 37.8% | 0.34 | -15.25 |
| FX 60m pullback | 15 | 29 | 41.4% | 0.25 | -12.20 |
| FX 60m pullback | 5_stress | 32 | 34.4% | 0.18 | -20.06 |
| FX 60m pullback | 15_stress | 29 | 34.5% | 0.10 | -19.02 |
| Gold 5m band | 0 | 44 | 40.9% | 0.98 | -0.43 |
| Gold 5m band | 15 | 7 | 42.9% | 1.23 | 0.87 |
| Gold 5m band | 5_stress | 18 | 38.9% | 0.88 | -1.32 |
| Gold 5m band | 15_stress | 7 | 42.9% | 1.19 | 0.73 |


## Execution and opportunity quality

A completed winner has positive realized R after the spread, adverse slippage, commission and applicable financing reserve. The zero-minute arm is a latency lower bound. Median entry deviation uses initial risk, with positive values representing a worse fill. PT and stop timing use the arrival clock. A target-ladder touch can occur after the policy's earlier exit and never substitutes for realized profit.

| Period, 5m | Entry dev R | Effective RR | Hold min | Target min | Stop min | MFE R | MAE R | Min to MFE | Giveback R | Spread R | Financed |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Feb–Mar development | 0.017 | 1.08 | 37 | 17 | 41 | 0.73 | -0.50 | 16 | 0.32 | 0.007 | 0 |
| September selection | -0.007 | 1.18 | 32 | 21 | 20 | 0.74 | -0.52 | 19 | 0.38 | 0.009 | 0 |
| October review | -0.043 | 1.21 | 60 | 27 | 40 | 0.75 | -0.66 | 19 | 0.32 | 0.010 | 1 |
| Apr–May transfer | 0.010 | 1.18 | 59 | 18 | 39 | 0.61 | -0.67 | 25 | 0.38 | 0.010 | 0 |
| July additional transfer | -0.037 | 1.12 | 50 | 26 | 38 | 0.70 | -0.74 | 24 | 0.58 | 0.010 | 0 |


| Hits before original stop | Fills | 0.5R | 0.75R | 1.0R | 1.25R | 1.5R | 2.0R | 3.0R |
|---|---|---|---|---|---|---|---|---|
| Feb–Mar development | 150 | 103 | 91 | 77 | 60 | 52 | 38 | 23 |
| September selection | 57 | 43 | 33 | 23 | 20 | 19 | 13 | 5 |
| October review | 79 | 55 | 45 | 35 | 31 | 25 | 19 | 8 |
| Apr–May transfer | 159 | 100 | 78 | 63 | 49 | 41 | 19 | 10 |
| July additional transfer | 86 | 55 | 45 | 38 | 30 | 25 | 18 | 9 |

Actual long entries cross ASK and mark exits at BID. Shorts cross BID and mark exits at ASK. A stop can gap through its level. Base and stress reserve $3.50/$5 per lot per side plus 0.5/1.5 bps of adverse slippage per side, or $0.02/$0.05 per ounce on Gold. A crossed 17:00 New York financing boundary reserves 1/2 bps with a triple Wednesday charge. No frozen five-minute position crossed it. Dated account-specific financing remains unverified.

### Patient-entry transfer

| Entry policy | Minutes | Fills | Fills/day | Net wins | PF | Net R |
|---|---|---|---|---|---|---|
| Original | 5 | 159 | 4.18 | 51.6% | 1.04 | 2.72 |
| Original | 15 | 105 | 2.76 | 47.6% | 0.95 | -2.13 |
| Original | 5_stress | 157 | 4.13 | 51.0% | 0.90 | -6.45 |
| Original | 15_stress | 110 | 2.89 | 43.6% | 0.77 | -10.65 |
| Wait for reference | 5 | 170 | 4.47 | 47.1% | 1.04 | 2.68 |
| Wait for reference | 15 | 116 | 3.05 | 44.0% | 0.98 | -0.97 |
| Wait for reference | 5_stress | 163 | 4.29 | 46.6% | 0.93 | -4.67 |
| Wait for reference | 15_stress | 112 | 2.95 | 42.9% | 0.89 | -4.99 |
| Wait for 0.15R improvement | 5 | 144 | 3.79 | 46.5% | 1.18 | 9.90 |
| Wait for 0.15R improvement | 15 | 97 | 2.55 | 44.3% | 1.10 | 3.73 |
| Wait for 0.15R improvement | 5_stress | 139 | 3.66 | 45.3% | 1.05 | 2.59 |
| Wait for 0.15R improvement | 15_stress | 93 | 2.45 | 43.0% | 0.92 | -3.10 |


### Second Gold quote publisher, July

The preregistered sensitivity kept entries and fills on Exness. Only the two reversal signals consulted HistData for a directional two-minute quote move. Of 96 relevant confirmations, 31 passed, 57 lacked sufficient directional movement and eight had stale or absent prices. The underlying HistData liquidity provider is unspecified.

| Arm | Fills | Win/loss/flat | Net win rate | Avg win R | Avg loss R | PF | R/fill | Total R |
|---|---|---|---|---|---|---|---|---|
| original 0 | 125 | 64/61/0 | 51.2% | 0.86 | -1.01 | 0.90 | -0.051 | -6.42 |
| original 5 | 86 | 45/41/0 | 52.3% | 0.78 | -0.98 | 0.88 | -0.057 | -4.93 |
| original 15 | 52 | 28/24/0 | 53.8% | 0.63 | -0.93 | 0.79 | -0.089 | -4.65 |
| original 5_stress | 85 | 44/41/0 | 51.8% | 0.79 | -1.04 | 0.81 | -0.094 | -7.98 |
| original 15_stress | 52 | 26/26/0 | 50.0% | 0.61 | -1.04 | 0.59 | -0.215 | -11.16 |
| publisher_gate 0 | 95 | 43/52/0 | 45.3% | 0.79 | -1.01 | 0.65 | -0.193 | -18.29 |
| publisher_gate 5 | 64 | 29/35/0 | 45.3% | 0.68 | -0.99 | 0.57 | -0.234 | -14.96 |
| publisher_gate 15 | 40 | 19/21/0 | 47.5% | 0.59 | -0.94 | 0.57 | -0.213 | -8.53 |
| publisher_gate 5_stress | 63 | 28/35/0 | 44.4% | 0.70 | -1.07 | 0.52 | -0.283 | -17.80 |
| publisher_gate 15_stress | 40 | 17/23/0 | 42.5% | 0.55 | -1.06 | 0.39 | -0.373 | -14.93 |


## October review exposures

Session labels use local London and New York clocks. The Asia/other bucket includes early London observations outside the narrow London and overlap labels. Regime uses the closed 8-bar minus 24-bar average divided by ATR.

| Dimension | Value | Selected | 5m fills | Net wins | Net R |
|---|---|---|---|---|---|
| session | Asia/other | 14 | 10 | 70.0% | 4.19 |
| session | London | 56 | 32 | 50.0% | -1.13 |
| session | London/New York overlap | 46 | 30 | 66.7% | 11.36 |
| session | New York | 9 | 7 | 57.1% | 1.15 |
| regime | down | 52 | 34 | 64.7% | 5.79 |
| regime | range | 42 | 25 | 60.0% | 10.63 |
| regime | up | 31 | 20 | 50.0% | -0.86 |
| side | Short | 78 | 46 | 65.2% | 15.32 |
| side | Long | 47 | 33 | 51.5% | 0.25 |


| Instrument | Selected | Per day | 5m fills | Net R | Median spread bps | P95 spread bps | Median ATR bps | Updates/15m | Partial days |
|---|---|---|---|---|---|---|---|---|---|
| AUDJPY | 1 | 0.05 | 1 | 1.26 | 0.000 | 0.000 | 6.62 | 622 | 0 |
| AUDUSD | 6 | 0.29 | 6 | 1.83 | 0.143 | 0.144 | 5.84 | 330 | 0 |
| EURGBP | 2 | 0.10 | 1 | 0.24 | 0.356 | 0.359 | 3.75 | 256 | 0 |
| EURJPY | 4 | 0.19 | 4 | 0.42 | 0.000 | 0.000 | 6.38 | 717 | 0 |
| EURUSD | 2 | 0.10 | 2 | 1.43 | 0.000 | 0.000 | 5.97 | 624 | 0 |
| GBPCHF | 1 | 0.05 | 1 | 0.16 | 0.272 | 0.274 | 5.48 | 460 | 0 |
| GBPJPY | 0 | 0.00 | 0 | 0.00 | 0.143 | 0.144 | 6.35 | 817 | 0 |
| GBPUSD | 2 | 0.10 | 2 | -2.15 | 0.075 | 0.076 | 5.66 | 750 | 0 |
| NZDUSD | 1 | 0.05 | 1 | 0.95 | 0.356 | 0.358 | 6.90 | 266 | 0 |
| USDCAD | 3 | 0.14 | 3 | 0.99 | 0.000 | 0.000 | 3.94 | 330 | 0 |
| USDCHF | 4 | 0.19 | 2 | 0.61 | 0.241 | 0.243 | 6.52 | 414 | 0 |
| USDJPY | 0 | 0.00 | 0 | 0.00 | 0.000 | 0.000 | 5.50 | 786 | 0 |
| XAGUSD | 0 | 0.00 | 0 | 0.00 | 2.636 | 2.876 | 31.08 | 903 | 0 |
| XAUUSD | 99 | 4.71 | 56 | 9.84 | 0.194 | 0.201 | 16.97 | 2845 | 0 |

Synchronized observed 15-minute Gold/Silver close returns correlated 0.842 across 1,899 pairs. Zero Silver selections followed a failed September gate. Signed currency counts, each leave-one-instrument and leave-one-currency result, and all fifteen portfolio comparisons are in qualification.json.

### Losing and inactive days

Negative days at five-minute arrival, shown in Nairobi dates and R.

2026-10-08 (-1.68R), 2026-10-13 (-1.85R), 2026-10-19 (-0.29R), 2026-10-26 (-1.92R), 2026-10-30 (-1.96R).

Zero-fill days 0. The chronological_days ledger retains every date, including every positive, flat and partial date.

## Apr–May transfer exposures

Session labels use local London and New York clocks. The Asia/other bucket includes early London observations outside the narrow London and overlap labels. Regime uses the closed 8-bar minus 24-bar average divided by ATR.

| Dimension | Value | Selected | 5m fills | Net wins | Net R |
|---|---|---|---|---|---|
| session | Asia/other | 28 | 18 | 61.1% | 1.68 |
| session | London | 129 | 78 | 46.2% | -7.09 |
| session | London/New York overlap | 102 | 57 | 56.1% | 6.70 |
| session | New York | 6 | 6 | 50.0% | 1.43 |
| regime | down | 96 | 61 | 45.9% | -4.08 |
| regime | range | 83 | 45 | 51.1% | 1.10 |
| regime | up | 86 | 53 | 58.5% | 5.69 |
| side | Short | 119 | 72 | 51.4% | 0.45 |
| side | Long | 146 | 87 | 51.7% | 2.27 |


| Instrument | Selected | Per day | 5m fills | Net R | Median spread bps | P95 spread bps | Median ATR bps | Updates/15m | Partial days |
|---|---|---|---|---|---|---|---|---|---|
| AUDJPY | 1 | 0.03 | 1 | -1.06 | 0.087 | 0.089 | 6.41 | 504 | 0 |
| AUDUSD | 5 | 0.13 | 5 | 0.64 | 0.138 | 0.140 | 7.66 | 475 | 0 |
| EURGBP | 9 | 0.24 | 9 | -1.80 | 0.346 | 0.348 | 3.40 | 226 | 0 |
| EURJPY | 10 | 0.26 | 8 | 1.57 | 0.000 | 0.000 | 4.28 | 538 | 0 |
| EURUSD | 9 | 0.24 | 8 | -1.43 | 0.000 | 0.000 | 5.13 | 551 | 0 |
| GBPCHF | 3 | 0.08 | 2 | -1.26 | 0.377 | 0.381 | 4.74 | 378 | 0 |
| GBPJPY | 3 | 0.08 | 3 | -3.67 | 0.141 | 0.235 | 5.25 | 652 | 0 |
| GBPUSD | 4 | 0.11 | 4 | 3.05 | 0.073 | 0.075 | 6.22 | 812 | 0 |
| NZDUSD | 9 | 0.24 | 8 | -1.10 | 0.340 | 0.343 | 7.70 | 293 | 0 |
| USDCAD | 5 | 0.13 | 4 | 0.24 | 0.000 | 0.000 | 3.54 | 282 | 0 |
| USDCHF | 6 | 0.16 | 6 | 0.77 | 0.255 | 0.257 | 6.29 | 341 | 0 |
| USDJPY | 1 | 0.03 | 1 | -0.67 | 0.000 | 0.000 | 4.53 | 556 | 0 |
| XAGUSD | 0 | 0.00 | 0 | 0.00 | 2.272 | 2.459 | 41.46 | 1500 | 0 |
| XAUUSD | 200 | 5.26 | 100 | 7.45 | 0.213 | 0.286 | 20.28 | 3123 | 0 |

Synchronized observed 15-minute Gold/Silver close returns correlated 0.817 across 3,431 pairs. Zero Silver selections followed a failed September gate. Signed currency counts, each leave-one-instrument and leave-one-currency result, and all fifteen portfolio comparisons are in qualification.json.

### Losing and inactive days

Negative days at five-minute arrival, shown in Nairobi dates and R.

2026-04-10 (-0.62R), 2026-04-14 (-1.62R), 2026-04-16 (-1.49R), 2026-04-17 (-0.19R), 2026-04-21 (-3.76R), 2026-04-23 (-2.19R), 2026-04-24 (-0.94R), 2026-04-27 (-0.63R), 2026-04-28 (-0.76R), 2026-05-06 (-2.22R), 2026-05-07 (-0.43R), 2026-05-14 (-1.41R), 2026-05-15 (-4.60R), 2026-05-19 (-0.21R), 2026-05-21 (-0.59R), 2026-05-26 (-0.56R), 2026-05-28 (-1.20R), 2026-05-29 (-0.55R).

Zero-fill days 0. The chronological_days ledger retains every date, including every positive, flat and partial date.

## July additional transfer exposures

Session labels use local London and New York clocks. The Asia/other bucket includes early London observations outside the narrow London and overlap labels. Regime uses the closed 8-bar minus 24-bar average divided by ATR.

| Dimension | Value | Selected | 5m fills | Net wins | Net R |
|---|---|---|---|---|---|
| session | Asia/other | 10 | 7 | 57.1% | 1.80 |
| session | London | 62 | 40 | 42.5% | -11.78 |
| session | London/New York overlap | 50 | 37 | 62.2% | 5.47 |
| session | New York | 3 | 2 | 50.0% | -0.41 |
| regime | down | 52 | 35 | 68.6% | 5.70 |
| regime | range | 33 | 20 | 55.0% | 4.65 |
| regime | up | 40 | 31 | 32.3% | -15.27 |
| side | Short | 69 | 44 | 56.8% | 2.37 |
| side | Long | 56 | 42 | 47.6% | -7.30 |


| Instrument | Selected | Per day | 5m fills | Net R | Median spread bps | P95 spread bps | Median ATR bps | Updates/15m | Partial days |
|---|---|---|---|---|---|---|---|---|---|
| AUDJPY | 0 | 0.00 | 0 | 0.00 | 0.000 | 0.000 | 5.36 | 486 | 0 |
| AUDUSD | 3 | 0.15 | 2 | -0.13 | 0.143 | 0.144 | 5.94 | 350 | 0 |
| EURGBP | 6 | 0.30 | 6 | -2.87 | 0.351 | 0.353 | 3.47 | 240 | 0 |
| EURJPY | 7 | 0.35 | 7 | -5.16 | 0.000 | 0.000 | 4.11 | 514 | 0 |
| EURUSD | 6 | 0.30 | 6 | -5.95 | 0.000 | 0.000 | 4.59 | 496 | 0 |
| GBPCHF | 1 | 0.05 | 0 | 0.00 | 0.368 | 0.371 | 4.56 | 404 | 0 |
| GBPJPY | 0 | 0.00 | 0 | 0.00 | 0.093 | 0.231 | 5.14 | 649 | 0 |
| GBPUSD | 1 | 0.05 | 1 | 0.34 | 0.075 | 0.075 | 5.64 | 732 | 0 |
| NZDUSD | 2 | 0.10 | 2 | 0.79 | 0.345 | 0.352 | 6.94 | 274 | 0 |
| USDCAD | 4 | 0.20 | 4 | -0.60 | 0.000 | 0.000 | 3.68 | 316 | 0 |
| USDCHF | 1 | 0.05 | 0 | 0.00 | 0.247 | 0.248 | 6.03 | 344 | 0 |
| USDJPY | 2 | 0.10 | 2 | -1.85 | 0.000 | 0.000 | 3.71 | 482 | 0 |
| XAGUSD | 0 | 0.00 | 0 | 0.00 | 2.913 | 3.045 | 37.20 | 832 | 0 |
| XAUUSD | 92 | 4.60 | 56 | 10.50 | 0.197 | 0.200 | 18.06 | 2975 | 0 |

Synchronized observed 15-minute Gold/Silver close returns correlated 0.847 across 1,811 pairs. Zero Silver selections followed a failed September gate. Signed currency counts, each leave-one-instrument and leave-one-currency result, and all fifteen portfolio comparisons are in qualification.json.

### Losing and inactive days

Negative days at five-minute arrival, shown in Nairobi dates and R.

2026-07-09 (-1.79R), 2026-07-14 (-2.22R), 2026-07-16 (-3.00R), 2026-07-17 (-4.95R), 2026-07-20 (-1.85R), 2026-07-22 (-1.26R), 2026-07-23 (-1.22R), 2026-07-27 (-0.72R), 2026-07-28 (-1.28R), 2026-07-29 (-0.01R).

Zero-fill days 0. The chronological_days ledger retains every date, including every positive, flat and partial date.

## Subscriber capital

Illustrative standard USD account, $29 per observed calendar month, 30× leverage, 0.01 minimum and lot step. One lot represents 100,000 base FX units, 100 oz Gold or 5,000 oz Silver. The simulator floors to the affordable lot, reserves margin and caps concurrent initial risk at 2%. Per-entry risk is 0.5% or 1% of settled cash. Account constraints enter this table only. Drawdown is measured on settled cash and omits intratrade marks. Fees are deducted from the interval result. An authenticated historical contract for a cent account was unavailable.

### October review

| Initial USD | Risk | Trades | Lot/margin/risk skips | Overlapping entries | Trading USD | Fee USD | After fee USD | Cash DD |
|---|---|---|---|---|---|---|---|---|
| 100 | 0.5% | 0 | 79 | 0 | 0.00 | 29 | -29.00 | 0.00% |
| 100 | 1.0% | 3 | 76 | 0 | 0.97 | 29 | -28.03 | 0.74% |
| 250 | 0.5% | 11 | 68 | 1 | 4.34 | 29 | -24.66 | 0.51% |
| 250 | 1.0% | 21 | 58 | 3 | 9.13 | 29 | -19.87 | 1.82% |
| 500 | 0.5% | 22 | 57 | 4 | 9.41 | 29 | -19.59 | 0.92% |
| 500 | 1.0% | 41 | 38 | 11 | 31.05 | 29 | 2.05 | 1.95% |
| 1000 | 0.5% | 41 | 38 | 11 | 38.09 | 29 | 9.09 | 0.82% |
| 1000 | 1.0% | 58 | 21 | 13 | 87.11 | 29 | 58.11 | 3.64% |
| 2500 | 0.5% | 70 | 9 | 20 | 141.36 | 29 | 112.36 | 1.77% |
| 2500 | 1.0% | 75 | 4 | 21 | 241.42 | 29 | 212.42 | 4.49% |
| 5000 | 0.5% | 77 | 2 | 24 | 320.47 | 29 | 291.47 | 2.17% |
| 5000 | 1.0% | 75 | 4 | 20 | 507.55 | 29 | 478.55 | 4.68% |


### Apr–May transfer

| Initial USD | Risk | Trades | Lot/margin/risk skips | Overlapping entries | Trading USD | Fee USD | After fee USD | Cash DD |
|---|---|---|---|---|---|---|---|---|
| 100 | 0.5% | 0 | 159 | 0 | 0.00 | 58 | -58.00 | 0.00% |
| 100 | 1.0% | 14 | 145 | 1 | -3.22 | 58 | -61.22 | 5.70% |
| 250 | 0.5% | 22 | 137 | 1 | 0.72 | 58 | -57.28 | 3.17% |
| 250 | 1.0% | 52 | 107 | 12 | -7.56 | 58 | -65.56 | 10.74% |
| 500 | 0.5% | 53 | 106 | 13 | -8.15 | 58 | -66.15 | 5.59% |
| 500 | 1.0% | 66 | 93 | 14 | 4.39 | 58 | -53.61 | 9.96% |
| 1000 | 0.5% | 71 | 88 | 19 | 10.12 | 58 | -47.88 | 4.51% |
| 1000 | 1.0% | 108 | 51 | 27 | 35.03 | 58 | -22.97 | 7.42% |
| 2500 | 0.5% | 122 | 37 | 31 | 70.82 | 58 | 12.82 | 4.11% |
| 2500 | 1.0% | 146 | 13 | 34 | 90.88 | 58 | 32.88 | 7.66% |
| 5000 | 0.5% | 150 | 9 | 38 | 134.17 | 58 | 76.17 | 3.68% |
| 5000 | 1.0% | 153 | 6 | 39 | 221.97 | 58 | 163.97 | 8.04% |


### July additional transfer

| Initial USD | Risk | Trades | Lot/margin/risk skips | Overlapping entries | Trading USD | Fee USD | After fee USD | Cash DD |
|---|---|---|---|---|---|---|---|---|
| 100 | 0.5% | 1 | 85 | 0 | -0.62 | 29 | -29.62 | 0.62% |
| 100 | 1.0% | 10 | 76 | 0 | -6.34 | 29 | -35.34 | 6.53% |
| 250 | 0.5% | 17 | 69 | 3 | -10.85 | 29 | -39.85 | 4.71% |
| 250 | 1.0% | 26 | 60 | 8 | -26.83 | 29 | -55.83 | 11.22% |
| 500 | 0.5% | 26 | 60 | 8 | -28.13 | 29 | -57.13 | 5.88% |
| 500 | 1.0% | 40 | 46 | 8 | -49.74 | 29 | -78.74 | 13.36% |
| 1000 | 0.5% | 41 | 45 | 9 | -50.44 | 29 | -79.44 | 6.84% |
| 1000 | 1.0% | 67 | 19 | 14 | -59.74 | 29 | -88.74 | 12.94% |
| 2500 | 0.5% | 76 | 10 | 19 | -64.09 | 29 | -93.09 | 6.48% |
| 2500 | 1.0% | 83 | 3 | 20 | -106.86 | 29 | -135.86 | 12.14% |
| 5000 | 0.5% | 86 | 0 | 24 | -124.26 | 29 | -153.26 | 6.73% |
| 5000 | 1.0% | 83 | 3 | 20 | -233.48 | 29 | -262.48 | 12.68% |


## Three ordered-quote review periods

These descriptive totals count the 79 trading weekdays that were scored after freezing the original portfolio. Position R is comparable across executable simulations. The periods are development data and the capital balances are separate scenarios.

| Portfolio | Minutes | Selected | Fills | Fills/day | Net wins | PF | R/fill | Net R |
|---|---|---|---|---|---|---|---|---|
| combined | 5 | 515 | 324 | 4.10 | 53.7% | 1.10 | 0.041 | 13.36 |
| combined | 15 | 515 | 214 | 2.71 | 51.9% | 1.00 | -0.001 | -0.28 |
| combined | 5_stress | 515 | 321 | 4.06 | 53.0% | 0.98 | -0.011 | -3.38 |
| combined | 15_stress | 515 | 216 | 2.73 | 48.1% | 0.79 | -0.092 | -19.83 |
| fx | 5 | 150 | 135 | 1.71 | 45.2% | 0.70 | -0.144 | -19.43 |
| fx | 15 | 150 | 107 | 1.35 | 43.9% | 0.67 | -0.145 | -15.52 |
| fx | 5_stress | 150 | 132 | 1.67 | 40.9% | 0.49 | -0.287 | -37.94 |
| fx | 15_stress | 150 | 106 | 1.34 | 34.9% | 0.38 | -0.362 | -38.37 |
| gold | 5 | 404 | 219 | 2.77 | 57.5% | 1.31 | 0.117 | 25.71 |
| gold | 15 | 404 | 137 | 1.73 | 54.7% | 1.12 | 0.045 | 6.16 |
| gold | 5_stress | 404 | 219 | 2.77 | 57.5% | 1.29 | 0.109 | 23.81 |
| gold | 15_stress | 404 | 138 | 1.75 | 55.1% | 1.11 | 0.042 | 5.81 |
| silver | 5 | 0 | 0 | 0.00 | — | — | — | 0.00 |
| silver | 15 | 0 | 0 | 0.00 | — | — | — | 0.00 |
| silver | 5_stress | 0 | 0 | 0.00 | — | — | — | 0.00 |
| silver | 15_stress | 0 | 0 | 0.00 | — | — | — | 0.00 |

All period, regime, delay, individual, capital, daily and source data remain available in the [qualification receipt](qualification.json).
