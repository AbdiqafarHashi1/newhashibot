# Cell 47 V2 measured ablations

| Variant | Full passes | <30 days | Median days | 2025 | 2026 | Paying paths | Firm breaches | Guard stops | Standalone paid | Continuous paid | Cash 80% | End equity | Continuous failure |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| V1 | 10/20 | 4 | 39.8125 | 5/12 | 5/8 | 10 | 0 | 1 | 8/23 | 3/23 | 1849.13 | 23173.40 | None |
| E1 | 7/20 | 5 | 10.083333333333334 | 4/12 | 3/8 | 7 | 0 | 2 | 8/23 | 3/23 | 1849.13 | 23173.40 | None |
| E4_exit | 10/20 | 4 | 39.8125 | 5/12 | 5/8 | 10 | 0 | 1 | 8/23 | 3/23 | 1849.13 | 23173.40 | None |
| E4_size | 10/20 | 4 | 39.83333333333333 | 5/12 | 5/8 | 9 | 0 | 2 | 8/23 | 3/23 | 1849.13 | 23173.40 | None |
| Eval_V2 | 7/20 | 5 | 13.291666666666666 | 4/12 | 3/8 | 7 | 0 | 1 | 8/23 | 3/23 | 1849.13 | 23173.40 | None |
| F2_roll | 10/20 | 4 | 39.8125 | 5/12 | 5/8 | 7 | 0 | 2 | 8/23 | 3/23 | 2254.64 | 23678.55 | None |
| F2_month_end | 10/20 | 4 | 39.8125 | 5/12 | 5/8 | 10 | 0 | 1 | 9/23 | 3/23 | 1849.13 | 23173.40 | None |
| F4_reserve | 10/20 | 4 | 39.8125 | 5/12 | 5/8 | 7 | 0 | 1 | 8/23 | 2/23 | 1323.95 | 23829.88 | None |
| F4_throttle | 10/20 | 4 | 39.8125 | 5/12 | 5/8 | 5 | 0 | 6 | 8/23 | 2/23 | 1217.58 | 22849.77 | STATIC_GUARD |
| Funded_V2 | 10/20 | 4 | 39.8125 | 5/12 | 5/8 | 10 | 0 | 3 | 14/23 | 4/23 | 1483.38 | 22875.77 | STATIC_GUARD |
| Combined_V2 | 7/20 | 5 | 13.291666666666666 | 4/12 | 3/8 | 6 | 0 | 3 | 14/23 | 4/23 | 1483.38 | 22875.77 | STATIC_GUARD |

## Replay gates

| Variant | Evaluation | Funded | Combined | Production promotion |
|---|---|---|---|---|
| V1 | False | False | False | No |
| E1 | False | False | False | No |
| E4_exit | False | False | False | No |
| E4_size | False | False | False | No |
| Eval_V2 | False | False | False | No |
| F2_roll | False | False | False | No |
| F2_month_end | False | False | False | No |
| F4_reserve | False | False | False | No |
| F4_throttle | False | False | False | No |
| Funded_V2 | False | False | False | No |
| Combined_V2 | False | False | False | No |

Year split reuses development tape and overlapping starts; not fresh independent out-of-sample qualification.
All payouts modeled; no provider approval or order submission. Raw attribution and excursion ledgers are in receipt.json.gz.
