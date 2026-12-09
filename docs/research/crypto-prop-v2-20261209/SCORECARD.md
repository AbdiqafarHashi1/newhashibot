# Cell 47 lifecycle comparison

Cash and trading returns are simulated. Marked drawdown uses sampled marks and the replay’s conservative adverse bounds.
Pass-duration and payout-delay medians are conditional on an observed pass or payout. A dash means the receipt lacks that observation.

| Variant | P1 | P2 given P1 | Full | Median days | Mean days | By 15 / 30 / 60 / 90 days | Paid paths | Purchase to cash, median d | Funded to cash, median d |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| V1 Control | 15/20 | 10/15 | 10/20 | 39.81 | 34.96 | 3 / 4 / 8 / 10 | 10/10 | 213.50 | 179.79 |
| Initial Evaluation V2 | 14/20 | 7/14 | 7/20 | 13.29 | 21.97 | 4 / 5 / 7 / 7 | 7/7 | 181.00 | 172.08 |
| Initial Funded V2 | 15/20 | 10/15 | 10/20 | 39.81 | 34.96 | 3 / 4 / 8 / 10 | 10/10 | 93.94 | 59.52 |
| Initial Combined V2 | 14/20 | 7/14 | 7/20 | 13.29 | 21.97 | 4 / 5 / 7 / 7 | 6/7 | 69.92 | 45.79 |
| Refined Evaluation, 72h C1 exit | 15/20 | 9/15 | 9/20 | 16.62 | 25.44 | 4 / 6 / 8 / 9 | 9/9 | 153.00 | 105.38 |
| Refined Funded, checked rolling | 15/20 | 10/15 | 10/20 | 39.81 | 34.96 | 3 / 4 / 8 / 10 | 10/10 | 107.27 | 60.83 |
| Refined hybrid, 72h C1 + rolling | 15/20 | 9/15 | 9/20 | 16.62 | 25.44 | 4 / 6 / 8 / 9 | 9/9 | 102.38 | 61.38 |
| V1, payout waiting sensitivity | 15/20 | 10/15 | 10/20 | 39.81 | 34.96 | 3 / 4 / 8 / 10 | 10/10 | 213.50 | 179.79 |
| Rolling, payout waiting sensitivity | 15/20 | 10/15 | 10/20 | 39.81 | 34.96 | 3 / 4 / 8 / 10 | 10/10 | 145.96 | 100.54 |

| Variant | Standalone paid | Continuous paid | Mean payout gap, days | Cash 80% | Cash 90% | End equity | Cash 80% + equity | Min equity | Peak mark | DD | Firm pre / post | Post-pass guards | Continuous stop |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---|
| V1 Control | 8/23 | 3 | 320.44 | 1,849.13 | 2,080.27 | 23,173.40 | 25,022.53 | 23,021.32 | 26,104.59 | 6.61% | 0 / 0 | 1 | Survived |
| Initial Evaluation V2 | 8/23 | 3 | 320.44 | 1,849.13 | 2,080.27 | 23,173.40 | 25,022.53 | 23,021.32 | — | 6.61% | 1 / 0 | 1 | Survived |
| Initial Funded V2 | 14/23 | 4 | 102.67 | 1,483.38 | 1,668.80 | 22,875.77 | 24,359.15 | 22,871.28 | — | 9.59% | 0 / 0 | 3 | STATIC_GUARD |
| Initial Combined V2 | 14/23 | 4 | 102.67 | 1,483.38 | 1,668.80 | 22,875.77 | 24,359.15 | 22,871.28 | — | 9.59% | 1 / 0 | 3 | STATIC_GUARD |
| Refined Evaluation, 72h C1 exit | 8/23 | 3 | 320.44 | 1,849.13 | 2,080.27 | 23,173.40 | 25,022.53 | 23,021.32 | 26,104.59 | 6.61% | 0 / 0 | 2 | Survived |
| Refined Funded, checked rolling | 14/23 | 5 | 170.02 | 2,443.32 | 2,748.74 | 23,601.74 | 26,045.07 | 23,138.28 | 25,865.38 | 9.02% | 0 / 0 | 0 | Survived |
| Refined hybrid, 72h C1 + rolling | 14/23 | 5 | 170.02 | 2,443.32 | 2,748.74 | 23,601.74 | 26,045.07 | 23,138.28 | 25,865.38 | 9.02% | 0 / 0 | 0 | Survived |
| V1, payout waiting sensitivity | 7/23 | 3 | 320.44 | 1,849.13 | 2,080.27 | 23,173.40 | 25,022.53 | 23,021.32 | 26,104.59 | 6.61% | 0 / 0 | 1 | Survived |
| Rolling, payout waiting sensitivity | 8/23 | 2 | 656.25 | 868.83 | 977.43 | 23,032.05 | 23,900.87 | 22,880.90 | 25,893.58 | 10.13% | 0 / 0 | 0 | Survived |

| Variant | Continuous closed positions | Win rate | Mean win | Mean loss | Net R per position | Profit factor | Fees | Slippage | Net funding | 2025 | 2026 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| V1 Control | 425 | 45.88% | 85.51 | -70.39 | 0.0228 | 1.03 | 1,273.31 | 1,061.09 | -34.65 | 5/12 | 5/8 |
| Initial Evaluation V2 | 425 | 45.88% | 85.51 | -70.39 | 0.0228 | 1.03 | 1,273.31 | 1,061.09 | -34.65 | 4/12 | 3/8 |
| Initial Funded V2 | 218 | 44.50% | 121.09 | -99.30 | -0.0046 | 0.98 | 935.76 | 779.80 | -21.73 | 5/12 | 5/8 |
| Initial Combined V2 | 218 | 44.50% | 121.09 | -99.30 | -0.0046 | 0.98 | 935.76 | 779.80 | -21.73 | 4/12 | 3/8 |
| Refined Evaluation, 72h C1 exit | 425 | 45.88% | 85.51 | -70.39 | 0.0228 | 1.03 | 1,273.31 | 1,061.09 | -34.65 | 5/12 | 4/8 |
| Refined Funded, checked rolling | 405 | 47.41% | 90.56 | -73.86 | 0.0626 | 1.11 | 1,291.43 | 1,076.19 | -48.13 | 5/12 | 5/8 |
| Refined hybrid, 72h C1 + rolling | 405 | 47.41% | 90.56 | -73.86 | 0.0626 | 1.11 | 1,291.43 | 1,076.19 | -48.13 | 5/12 | 4/8 |
| V1, payout waiting sensitivity | 425 | 45.88% | 85.51 | -70.39 | 0.0228 | 1.03 | 1,273.31 | 1,061.09 | -34.65 | 5/12 | 5/8 |
| Rolling, payout waiting sensitivity | 421 | 45.13% | 82.79 | -71.92 | 0.0030 | 0.95 | 1,289.14 | 1,074.29 | -12.82 | 5/12 | 5/8 |

## Frozen 2024 comparison

| Variant | Passes | Paying paths | Standalone months | Continuous months | Continuous cash 80% | End equity | Continuous stop |
|---|---:|---:|---:|---:|---:|---:|---|
| V1 | 1/3 | 0/1 | 3/9 | 1 | 908.49 | 24,395.05 | Survived |
| F-roll-checked | 1/3 | 0/1 | 5/9 | 5 | 3,149.51 | 24,204.60 | Survived |
| F-roll-eligibility | 1/3 | 0/1 | 2/9 | 2 | 1,218.08 | 24,444.37 | Survived |
| V1-eligibility | 1/3 | 0/1 | 2/9 | 1 | 908.49 | 24,395.05 | Survived |
| E-phase1-stalled-c1 | 2/3 | 0/2 | 3/9 | 1 | 908.49 | 24,395.05 | Survived |
| Hybrid-stall-roll | 2/3 | 0/2 | 5/9 | 5 | 3,149.51 | 24,204.60 | Survived |

## Combined execution stress

| Variant | Passes | Paying paths | Standalone months | Continuous months | Continuous cash 80% | End equity | Continuous stop |
|---|---:|---:|---:|---:|---:|---:|---|
| V1 | 10/20 | 10/10 | 8/23 | 3 | 1,849.13 | 23,173.40 | Survived |
| V1/fee-spread-stop | 6/20 | 0/6 | 6/23 | 1 | 911.77 | 22,877.96 | STATIC_GUARD |
| V1/execution | 5/20 | 5/5 | 7/23 | 2 | 935.11 | 22,857.19 | STATIC_GUARD |
| F-roll-checked/fee-spread-stop | 6/20 | 3/6 | 12/23 | 3 | 1,543.88 | 22,858.97 | STATIC_GUARD |
| F-roll-checked/execution | 5/20 | 5/5 | 11/23 | 3 | 1,162.26 | 22,858.08 | STATIC_GUARD |
| F-roll-eligibility/fee-spread-stop | 6/20 | 3/6 | 7/23 | 2 | 1,188.78 | 22,875.93 | STATIC_GUARD |
| F-roll-eligibility/execution | 5/20 | 5/5 | 7/23 | 2 | 846.61 | 22,862.72 | STATIC_GUARD |
| V1-eligibility/fee-spread-stop | 6/20 | 0/6 | 5/23 | 1 | 911.77 | 22,877.96 | STATIC_GUARD |
| V1-eligibility/execution | 5/20 | 5/5 | 7/23 | 2 | 935.11 | 22,857.19 | STATIC_GUARD |

## Individual stress ablations

| Variant | Passes | Paying paths | Standalone months | Continuous months | Continuous cash 80% | End equity | Continuous stop |
|---|---:|---:|---:|---:|---:|---:|---|
| V1 | 10/20 | 10/10 | 8/23 | 3 | 1,849.13 | 23,173.40 | Survived |
| V1/commission-25pct | 8/20 | 7/8 | 8/23 | 2 | 1,334.89 | 23,168.96 | Survived |
| V1/spread-5bp | 8/20 | 1/8 | 7/23 | 1 | 949.74 | 22,863.77 | STATIC_GUARD |
| V1/stop-5bp | 9/20 | 9/9 | 8/23 | 2 | 1,367.22 | 23,130.46 | Survived |
| V1/entry-hour | 8/20 | 3/8 | 8/23 | 3 | 1,675.84 | 22,886.77 | STATIC_GUARD |
| V1/target-next-open | 9/20 | 9/9 | 8/23 | 2 | 1,393.97 | 22,876.53 | STATIC_GUARD |
| V1/missed-5pct | 8/20 | 8/8 | 7/23 | 2 | 1,330.71 | 23,528.79 | Survived |
| V1/quantity-minimum | 10/20 | 10/10 | 8/23 | 1 | 880.47 | 22,875.38 | STATIC_GUARD |
| F-roll-checked/commission-25pct | 8/20 | 8/8 | 12/23 | 2 | 659.65 | 22,877.73 | STATIC_GUARD |
| F-roll-checked/spread-5bp | 8/20 | 4/8 | 12/23 | 2 | 1,113.07 | 22,863.77 | STATIC_GUARD |
| F-roll-checked/stop-5bp | 9/20 | 9/9 | 12/23 | 2 | 682.76 | 22,871.75 | STATIC_GUARD |
| F-roll-checked/entry-hour | 8/20 | 5/8 | 12/23 | 3 | 1,006.59 | 22,886.77 | STATIC_GUARD |
| F-roll-checked/target-next-open | 9/20 | 9/9 | 14/23 | 3 | 1,131.97 | 22,880.51 | STATIC_GUARD |
| F-roll-checked/missed-5pct | 8/20 | 8/8 | 14/23 | 4 | 1,630.47 | 23,598.03 | Survived |
| F-roll-checked/quantity-minimum | 10/20 | 10/10 | 13/23 | 5 | 2,438.31 | 23,610.59 | Survived |
| F-roll-eligibility/commission-25pct | 8/20 | 8/8 | 8/23 | 1 | 334.78 | 22,869.37 | STATIC_GUARD |
| F-roll-eligibility/spread-5bp | 8/20 | 2/8 | 7/23 | 1 | 803.52 | 22,876.15 | STATIC_GUARD |
| F-roll-eligibility/stop-5bp | 9/20 | 9/9 | 8/23 | 1 | 340.49 | 22,877.49 | STATIC_GUARD |
| F-roll-eligibility/entry-hour | 8/20 | 3/8 | 8/23 | 3 | 1,244.16 | 22,886.77 | STATIC_GUARD |
| F-roll-eligibility/target-next-open | 9/20 | 9/9 | 9/23 | 2 | 789.30 | 22,869.17 | STATIC_GUARD |
| F-roll-eligibility/missed-5pct | 8/20 | 8/8 | 8/23 | 3 | 1,652.30 | 23,392.72 | Survived |
| F-roll-eligibility/quantity-minimum | 10/20 | 10/10 | 8/23 | 2 | 864.25 | 23,036.89 | Survived |
| V1-eligibility/commission-25pct | 8/20 | 7/8 | 7/23 | 2 | 1,334.89 | 23,168.96 | Survived |
| V1-eligibility/spread-5bp | 8/20 | 0/8 | 6/23 | 1 | 949.74 | 22,863.77 | STATIC_GUARD |
| V1-eligibility/stop-5bp | 9/20 | 9/9 | 7/23 | 2 | 1,367.22 | 23,130.46 | Survived |
| V1-eligibility/entry-hour | 8/20 | 3/8 | 7/23 | 3 | 1,249.66 | 22,886.77 | STATIC_GUARD |
| V1-eligibility/target-next-open | 9/20 | 9/9 | 7/23 | 2 | 1,393.97 | 22,876.53 | STATIC_GUARD |
| V1-eligibility/missed-5pct | 8/20 | 8/8 | 7/23 | 2 | 1,330.71 | 23,528.79 | Survived |
| V1-eligibility/quantity-minimum | 10/20 | 10/10 | 7/23 | 1 | 880.47 | 22,875.38 | STATIC_GUARD |
