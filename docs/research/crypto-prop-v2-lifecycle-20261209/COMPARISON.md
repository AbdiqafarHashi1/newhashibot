# Lifecycle comparison

Cash at the 80% split. Drawdown and trough follow the replay’s marked-equity convention.
Payout and repeat counts are right-censored. A guard exit means the continuous simulated account stopped.

## Matched benchmark and original stress

| Arm | P1 | Full | Day 30 / 90 | Median days | First / repeat pay | Median days to first cash | Standalone paid | Continuous paid | Cash | Equity plus cash | Trough | Firm pre / post | Post-pass guards | Continuous exit |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| V1 | 15 | 10/20 | 4 / 10 | 39.81 | 10 / 1 | 213.50 | 8/23 | 3 | 1,849.13 | 25,022.53 | 23,021.32 | 0 / 0 | 1 | Survived |
| V1-waiting | 15 | 10/20 | 4 / 10 | 39.81 | 10 / 1 | 213.50 | 7/23 | 3 | 1,849.13 | 25,022.53 | 23,021.32 | 0 / 0 | 1 | Survived |
| E-relative | 15 | 11/20 | 6 / 11 | 29.04 | 11 / 1 | 244.00 | 7/23 | 3 | 1,849.13 | 25,022.53 | 23,021.32 | 0 / 0 | 1 | Survived |
| F-protected-rolling | 15 | 10/20 | 4 / 10 | 39.81 | 10 / 8 | 111.40 | 6/23 | 7 | 2,688.10 | 26,028.84 | 23,137.69 | 0 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling | 15 | 11/20 | 6 / 11 | 29.04 | 11 / 9 | 106.12 | 6/23 | 7 | 2,688.10 | 26,028.84 | 23,137.69 | 0 / 0 | 0 | Survived |
| V1-waiting/spread | 14 | 8/20 | 4 / 8 | 30.79 | 0 / 0 | — | 6/23 | 1 | 949.74 | 23,813.51 | 22,863.77 | 0 / 0 | 6 | STATIC_GUARD |
| V1-waiting/cost-combined | 14 | 6/20 | 3 / 6 | 30.75 | 0 / 0 | — | 5/23 | 1 | 911.77 | 23,789.73 | 22,866.29 | 0 / 0 | 6 | STATIC_GUARD |
| V1-waiting/execution-combined | 13 | 5/20 | 3 / 5 | 20.42 | 5 / 1 | 214.00 | 7/23 | 2 | 935.11 | 23,792.30 | 22,857.19 | 1 / 0 | 1 | STATIC_GUARD |
| E-relative/spread | 13 | 8/20 | 4 / 8 | 32.77 | 0 / 0 | — | 6/23 | 1 | 949.74 | 23,813.51 | 22,863.77 | 1 / 0 | 5 | STATIC_GUARD |
| E-relative/cost-combined | 13 | 7/20 | 4 / 7 | 25.75 | 0 / 0 | — | 5/23 | 1 | 911.77 | 23,789.73 | 22,866.29 | 1 / 0 | 6 | STATIC_GUARD |
| E-relative/execution-combined | 13 | 7/20 | 4 / 7 | 20.42 | 7 / 1 | 183.00 | 7/23 | 2 | 935.11 | 23,792.30 | 22,857.19 | 0 / 0 | 1 | STATIC_GUARD |
| F-protected-rolling/spread | 14 | 8/20 | 4 / 8 | 30.79 | 8 / 5 | 147.83 | 3/23 | 3 | 1,207.81 | 24,101.55 | 22,884.59 | 0 / 0 | 0 | Survived |
| F-protected-rolling/cost-combined | 14 | 6/20 | 3 / 6 | 30.75 | 6 / 6 | 127.42 | 2/23 | 5 | 1,978.59 | 24,944.37 | 22,922.60 | 0 / 0 | 0 | Survived |
| F-protected-rolling/execution-combined | 13 | 5/20 | 3 / 5 | 20.42 | 5 / 1 | 172.67 | 6/23 | 5 | 1,960.94 | 24,972.54 | 22,953.18 | 1 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling/spread | 13 | 8/20 | 4 / 8 | 32.77 | 8 / 4 | 153.04 | 3/23 | 3 | 1,207.81 | 24,101.55 | 22,884.59 | 1 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling/cost-combined | 13 | 7/20 | 4 / 7 | 25.75 | 7 / 5 | 134.75 | 2/23 | 5 | 1,978.59 | 24,944.37 | 22,922.60 | 1 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling/execution-combined | 13 | 7/20 | 4 / 7 | 20.42 | 7 / 4 | 102.92 | 6/23 | 5 | 1,960.94 | 24,972.54 | 22,953.18 | 0 / 0 | 0 | Survived |

## Supplemental execution stress

| Arm | P1 | Full | Day 30 / 90 | Median days | First / repeat pay | Median days to first cash | Standalone paid | Continuous paid | Cash | Equity plus cash | Trough | Firm pre / post | Post-pass guards | Continuous exit |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| V1 | 15 | 10/20 | 4 / 10 | 39.81 | 10 / 1 | 213.50 | 8/23 | 3 | 1,849.13 | 25,022.53 | 23,021.32 | 0 / 0 | 1 | Survived |
| V1-waiting | 15 | 10/20 | 4 / 10 | 39.81 | 10 / 1 | 213.50 | 7/23 | 3 | 1,849.13 | 25,022.53 | 23,021.32 | 0 / 0 | 1 | Survived |
| E-relative | 15 | 11/20 | 6 / 11 | 29.04 | 11 / 1 | 244.00 | 7/23 | 3 | 1,849.13 | 25,022.53 | 23,021.32 | 0 / 0 | 1 | Survived |
| F-protected-rolling | 15 | 10/20 | 4 / 10 | 39.81 | 10 / 8 | 111.40 | 6/23 | 7 | 2,688.10 | 26,028.84 | 23,137.69 | 0 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling | 15 | 11/20 | 6 / 11 | 29.04 | 11 / 9 | 106.12 | 6/23 | 7 | 2,688.10 | 26,028.84 | 23,137.69 | 0 / 0 | 0 | Survived |
| V1-waiting/moderate-friction | 14 | 7/20 | 4 / 7 | 25.58 | 3 / 0 | 275.00 | 6/23 | 1 | 943.70 | 23,821.77 | 22,872.41 | 0 / 0 | 4 | STATIC_GUARD |
| V1-waiting/mixed-friction-and-fills | 14 | 7/20 | 4 / 7 | 25.54 | 7 / 0 | 426.00 | 6/23 | 2 | 1,277.06 | 24,507.82 | 23,071.72 | 0 / 0 | 0 | Survived |
| V1-waiting/wider-spread | 14 | 7/20 | 2 / 7 | 42.67 | 0 / 0 | — | 5/23 | 1 | 876.47 | 23,738.79 | 22,862.32 | 0 / 0 | 7 | STATIC_GUARD |
| E-relative/moderate-friction | 14 | 8/20 | 4 / 8 | 32.71 | 3 / 0 | 275.00 | 6/23 | 1 | 943.70 | 23,821.77 | 22,872.41 | 0 / 0 | 5 | STATIC_GUARD |
| E-relative/mixed-friction-and-fills | 14 | 7/20 | 4 / 7 | 25.54 | 7 / 0 | 426.00 | 6/23 | 2 | 1,277.06 | 24,507.82 | 23,071.72 | 0 / 0 | 0 | Survived |
| E-relative/wider-spread | 13 | 7/20 | 3 / 7 | 39.88 | 0 / 0 | — | 5/23 | 1 | 876.47 | 23,738.79 | 22,862.32 | 2 / 0 | 7 | STATIC_GUARD |
| F-protected-rolling/moderate-friction | 14 | 7/20 | 4 / 7 | 25.58 | 7 / 5 | 147.38 | 5/23 | 5 | 1,860.76 | 24,781.96 | 22,889.32 | 0 / 0 | 0 | Survived |
| F-protected-rolling/mixed-friction-and-fills | 14 | 7/20 | 4 / 7 | 25.54 | 7 / 6 | 147.38 | 4/23 | 4 | 1,482.90 | 24,404.47 | 22,889.16 | 0 / 0 | 0 | Survived |
| F-protected-rolling/wider-spread | 14 | 7/20 | 2 / 7 | 42.67 | 6 / 5 | 177.00 | 2/23 | 2 | 753.68 | 23,747.60 | 22,910.32 | 0 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling/moderate-friction | 14 | 8/20 | 4 / 8 | 32.71 | 8 / 6 | 131.88 | 5/23 | 5 | 1,860.76 | 24,781.96 | 22,889.32 | 0 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling/mixed-friction-and-fills | 14 | 7/20 | 4 / 7 | 25.54 | 7 / 6 | 147.38 | 4/23 | 4 | 1,482.90 | 24,404.47 | 22,889.16 | 0 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling/wider-spread | 13 | 7/20 | 3 / 7 | 39.88 | 5 / 4 | 189.25 | 2/23 | 2 | 753.68 | 23,747.60 | 22,910.32 | 2 / 0 | 0 | Survived |

## 2023 confirmation quarter

| Arm | P1 | Full | Day 30 / 90 | Median days | First / repeat pay | Median days to first cash | Standalone paid | Continuous paid | Cash | Equity plus cash | Trough | Firm pre / post | Post-pass guards | Continuous exit |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| V1 | 0 | 0/1 | 0 / 0 | — | 0 / 0 | — | 0/3 | 1 | 900.51 | 26,325.30 | 24,385.19 | 0 / 0 | 0 | Survived |
| V1-waiting | 0 | 0/1 | 0 / 0 | — | 0 / 0 | — | 0/3 | 1 | 900.51 | 26,273.55 | 24,385.19 | 0 / 0 | 0 | Survived |
| E-relative | 0 | 0/1 | 0 / 0 | — | 0 / 0 | — | 0/3 | 1 | 900.51 | 26,273.55 | 24,385.19 | 0 / 0 | 0 | Survived |
| F-protected-rolling | 0 | 0/1 | 0 / 0 | — | 0 / 0 | — | 0/3 | 2 | 816.65 | 25,786.76 | 24,357.28 | 0 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling | 0 | 0/1 | 0 / 0 | — | 0 / 0 | — | 0/3 | 2 | 816.65 | 25,786.76 | 24,357.28 | 0 / 0 | 0 | Survived |

## 2024 previously inspected dates

| Arm | P1 | Full | Day 30 / 90 | Median days | First / repeat pay | Median days to first cash | Standalone paid | Continuous paid | Cash | Equity plus cash | Trough | Firm pre / post | Post-pass guards | Continuous exit |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| V1 | 1 | 1/3 | 1 / 1 | 16.54 | 0 / 0 | — | 3/9 | 1 | 908.49 | 25,303.54 | 23,694.14 | 0 / 0 | 0 | Survived |
| V1-waiting | 1 | 1/3 | 1 / 1 | 16.54 | 0 / 0 | — | 2/9 | 1 | 908.49 | 25,303.54 | 23,694.14 | 0 / 0 | 0 | Survived |
| E-relative | 2 | 1/3 | 1 / 1 | 16.54 | 0 / 0 | — | 2/9 | 1 | 908.49 | 25,303.54 | 23,694.14 | 1 / 0 | 0 | Survived |
| F-protected-rolling | 1 | 1/3 | 1 / 1 | 16.54 | 1 / 1 | 40.08 | 3/9 | 4 | 1,665.03 | 25,696.64 | 23,638.12 | 0 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling | 2 | 1/3 | 1 / 1 | 16.54 | 1 / 1 | 40.08 | 3/9 | 4 | 1,665.03 | 25,696.64 | 23,638.12 | 1 / 0 | 0 | Survived |

## Staggered starts on the pinned tape

| Arm | P1 | Full | Day 30 / 90 | Median days | First / repeat pay | Median days to first cash | Standalone paid | Continuous paid | Cash | Equity plus cash | Trough | Firm pre / post | Post-pass guards | Continuous exit |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| V1 | 4 | 3/7 | 2 / 3 | 24.83 | 1 / 0 | 114.00 | 8/23 | 3 | 1,849.13 | 25,022.53 | 23,021.32 | 0 / 0 | 0 | Survived |
| V1-waiting | 4 | 3/7 | 2 / 3 | 24.83 | 1 / 0 | 114.00 | 7/23 | 3 | 1,849.13 | 25,022.53 | 23,021.32 | 0 / 0 | 0 | Survived |
| E-relative | 4 | 3/7 | 2 / 3 | 25.79 | 1 / 0 | 114.00 | 7/23 | 3 | 1,849.13 | 25,022.53 | 23,021.32 | 1 / 0 | 0 | Survived |
| F-protected-rolling | 4 | 3/7 | 2 / 3 | 24.83 | 2 / 0 | 102.10 | 6/23 | 7 | 2,688.10 | 26,028.84 | 23,137.69 | 0 / 0 | 0 | Survived |
| Hybrid-relative-protected-rolling | 4 | 3/7 | 2 / 3 | 25.79 | 2 / 0 | 100.83 | 6/23 | 7 | 2,688.10 | 26,028.84 | 23,137.69 | 1 / 0 | 0 | Survived |
