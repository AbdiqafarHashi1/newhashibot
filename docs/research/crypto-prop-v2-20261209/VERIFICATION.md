# Verification and release qualification

## Tests and fixtures

| Check | V2 research branch | Pinned V1 |
|---|---|---|
| Mission 1 Python after restoring historical inputs and refreshing the snapshot of current instrument filters | 167 passed | 155 passed |
| Focused V2 research tests | 12 passed | Added on V2 |
| Cell 47 native TypeScript and embedded backend test | 2 passed | 2 passed |
| Broader TypeScript research plus the two native suites | 10 files passed, 2 failed | Same two failures |
| Application TypeScript typecheck | Passed | No V2 runtime changes |
| MT5 Cell 47 runner | 3 passed | Same source |

The initial GitHub run lacked NumPy and two normalized fixtures. Local NumPy 2.3.5 resolved the missing dependency. On both revisions the 32 historical Binance requests were restored and their payload hashes matched the original manifest. The original exchange-info snapshot was absent, and its live endpoint returned different bytes. The test rerun used a current instrument-filter snapshot and strictly verified historical candles and funding. This substitute affects the older test fixture only. Cell 47 replay retained its exact archive inputs. The original TypeScript failures reproduced on V1 with identical source files. `phaseBPortfolioCertification.test.ts` raised `NATIVE_KLINE_FIELDS_MISSING`, and `prompt1CanonicalPipeline.test.ts` failed the `DAILY_SAFETY_LOCK` assertion at line 83. [Original GitHub Actions job logs](https://github.com/AbdiqafarHashi1/newhashibot/actions/runs/48213936156)

```sh
PYTHONPATH=scripts/research/mission1 python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop_v2*.py'
PYTHONPATH=scripts/research/mission1 python3 -m unittest discover -s scripts/research/mission1 -p 'test_*.py'
node --import tsx --test tests/research/*.test.ts tests/execution/cell47Native.test.ts tests/execution/cell47Backend.database.test.mjs
npm run typecheck
(cd mt5-agent && python3 -m unittest discover -s tests -p test_cell47_runner.py)
```

The full Python suite requires `.tmp/personal-crypto-input.json` and `.tmp/qualification-b-input.json`. Run `scripts/research/gold-turbo/prepare_crypto_validation.py` and `scripts/research/mission1/prepare_qualification_b.py` in that order with the pinned historical data restored from the URLs in `docs/research/personal-edge-20261127/data-index.json` and valid instrument metadata. The connected runtime and account databases were outside this research scope.

## Provider observations and modeling limits

- **CFT.** The current FAQ confirms zero minimum evaluation trading days, no maximum duration, equity-based 5%/10% evaluation limits, the 00:05 UTC daily balance anchor, and standard final-stage withdrawal eligibility after 15 traded days or 30 calendar days, with flat inventory. The matched replay still approximates the daily balance at 00:00 and carries conservative hourly adverse marks. The waiting-period sensitivity uses distinct UTC dates with entries, counts calendar time from stage activation or the previous modeled payout, and applies immediate review. Official traded-day definition and platform history, accurate balance snapshots, 00:10 UTC profit-cap accounting, KYC, real reward approval and per-instrument lot/fee/margin constraints require account-specific evidence. [Official CFT FAQ](https://cryptofundtrader.com/faq/)
- **BrightFunded.** The official 2-Step page confirms 8%/5% targets, three profitable days per phase with at least 0.5% net, 4% daily loss against higher start-of-day balance or equity, and 8% static loss. The standard payout schedule starts from the first trade in the cycle and is 14 days. Bright has its own buffer and minimum payout conditions. [Official BrightFunded 2-Step rules](https://help.brightfunded.com/en/articles/18450320-2-step-bright-evaluation-rules)
- **HyroTrader.** Official rules cap daily credited evaluation profit at 40% of the target, preserve full losing days and impose additional low-cap exposure conditions. The CFT ledger cannot certify the Hyro profit-credit ledger, account mode or venue exposure. No provider preset is nominated based on this work. [Official HyroTrader risk rules](https://www.hyrotrader.com/faq/rules/what-are-the-risk-management-conditions-at-hyrotrader/)
- **Execution.** Minute observations cover the closest original miss. Full campaigns retain hourly trade and mark bars, stop-first ambiguity, observed funding and fixed price friction. Stress lot increments and min notional are scenarios. They do not certify actual Binance, MT5, CFT or Bybit instrument terms. The isolated stop-slip scenario moves stop fills; adverse marked bounds still follow the hourly mark model. Exact spread, stop-market liquidity, queueing and correlated daily-loss minima require provider-resolution data.
- **Statistics.** The closed-position expectancy denominator is initial stop distance times initial quantity. Net P&L includes fees and funding. MFE/MAE are price-based and stop-first. Partial legs are aggregated. Grouped streaks are ordered within the reported pooled slice. Censored open positions are retained separately. A 0.01R band around zero is reported as breakeven, and −0.95R or worse is defined as full loss. Month-threshold duration uses hourly close observations. Overlap prevents interpreting cohort or staggered pair counts as independent trials.

## Qualification checklist

| Gate | Result |
|---|---|
| Exact pinned control reproduction with 790 input hashes | Passed |
| Three existing trading engines and research-only implementation | Passed |
| Material Evaluation pass-rate improvement with no safety regression | None |
| Checked rolling pinned matched replay gate | Passed for immediate-eligibility sensitivity |
| Waiting-aware sustained cash and frequency improvement | Failed on pinned tape |
| Continuous survival under combined cost and execution stress | Failed |
| Fresh lifecycle conversion and independent sample size | Insufficient |
| Common Python replay and TypeScript execution parity for a new policy | No V2 runtime candidate selected |
| Provider-specific payout eligibility, provider mark and lot verification, and nominated connected demo | Pending evidence |
| Commercial promotion | Retain V1. No V2 demo qualification. |

Any future V2 experiment should start from the exact V1 and waiting-aware controls, collect provider marks, trades and reward review examples offline, and lock a larger chronological validation window before selection. Do not regenerate or retune the initial experiment grid.
