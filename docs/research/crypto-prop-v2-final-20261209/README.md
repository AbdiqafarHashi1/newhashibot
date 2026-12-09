# Final Cell 47 speed and ignition comparison

**Select V1 Evaluation plus F-protected-rolling for main.** Retain the tested funded base risk of 0.55%, protected risk of 0.25%, and CFT eligibility model of 15 traded days or 30 calendar days. The requested 14-day first reward is not the standard CFT schedule. The 0.38% protected rate in that sensitivity replaces the tested 0.25% rate.

The two experimental tiers had a faster median among the accounts that paid. They reduced first-payout conversion and continuous cash generation on the 2024 comparison. The provider-aligned hybrid also left more passing accounts unpaid on the pinned replay. Given the follow-up and payout evidence, the promoted release uses the preserved fallback rules.

## Pinned 20-cohort lifecycle

Dollar amounts in this table are modeled trader cash at the 80% split. The +2% column classifies the actual first debit gross, before the trader split, against $500 on the $25,000 account. A $500 debit pays the trader $400 at the 80% split.

| Variant | Full / under 30 days | Median completion | First paid | First debit ≥2% | Purchase to first paid, median | Cohort cash | Continuous cash | Firm breaches |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| V1 + F-protected-rolling | 10 / 4 | 39.81 d | 10/10 | 1/10 | 111.40 d | $12,350.10 | $2,688.10 | 0 |
| E-relative + floating guard + protected rolling | 11 / 6 | 29.04 d | 11/11 | See CSV | 116.13 d | $12,749.92 | $2,688.10 | 0 |
| Guard + requested ignition, 14 days and 0.38% after debit | 11 / 6 | 29.04 d | 9/11 | 9/11 | 63.71 d | $15,783.58 | $3,725.18 | 0 |
| Guard + CFT-aligned ignition, standard wait and 0.25% after debit | 11 / 6 | 29.04 d | 8/11 | 8/11 | 65.56 d | $12,566.91 | $2,796.37 | 0 |

The requested accelerated tier paid two cohorts within one hour of day 14 after funding. Its median from funding to first payout was 38.33 days across paying accounts. The CFT-aligned tier paid on a 45.77-day conditional median from funding and had no payout within an hour of day 14. Both tiers use the 0.85% first-withdrawal ceiling, require 2.25% eligible underlying profit and require an actual first gross debit of at least 2%. They switch risks only after the debit record exists. F-protected-rolling's reserve, relative cost screen, headroom cap, month lock and reward ledger remain enabled in both experiments.

## 2024, 2023 and stress

- On June 12, 2024 at **12:22 UTC**, synchronized ETH and SOL marks reached $23,647.97 versus a $24,514.19 modeled day-opening reference. The floating guard closed at minute prices after fees and slippage for a $23,610.04 balance. The E-relative arm without the guard had one daily firm breach in that window. Holding candle and provider assumptions fixed, the guarded arms recorded zero. April 9 and June 12 were checked with checksum-verified minute marks and trade bars.
- The 2024 setup had one completion per main arm. Median purchase to cash was 40.08 days for the fallback, 35.08 days for requested ignition, and 37.79 days for CFT-aligned ignition. Continuous cash fell from **$1,665.03 and four paying months** to **$1,286.57 and three** with requested ignition, and **$835.70 and two** with CFT-aligned ignition. That is approximately a 50% cash decline in the provider-aligned arm.
- In 2023 the sole Evaluation start failed in every arm. All Funded accounts survived continuously. The fallback paid twice and withdrew $816.65. Both ignition arms paid twice and withdrew $839.09, with lower ending equity and cash combined.
- Both ignition arms survived all six continuous execution stress scenarios and recorded zero modeled firm breaches on those scenarios. Payout conversion was still weaker in several of them. In the combined delay, missed-fill and lot-size scenario, the provider-aligned arm paid 5/9 passed cohorts versus 5/5 for the fallback. Under the widest-spread scenario it paid 2/5 versus the fallback’s 6/7. The fallback had one modeled pre-pass daily breach in combined execution stress, with zero post-pass firm breaches and six continuous survivals.
- Across full replay windows the hourly guard screen uses conservative adverse bounds and adverse bar quote or stop fills when synchronized minute data is unavailable. A sum of extrema from different symbols is not a synchronized equity observation. The two 2024 targeted windows use minute opens/closes and resting bracket simulation. Funding settlement, venue quotes, order latency and CFT's true daily reset remain provider-resolution concerns.

[All exact comparisons](comparison.csv) · [Prior funded qualification](../crypto-prop-v2-lifecycle-20261209/README.md) · [Official CFT rules](https://cryptofundtrader.com/faq/)

## Reproduction

Use the existing checksum-verified archive cache and Python 3.12. The fallback control reproduced its prior lifecycle metrics and the exact original unmodified V1 control matched its pinned cohort outcomes and Funded account records.

```sh
export PYTHONPATH=scripts/research/mission1
runner=scripts/research/mission1/crypto_prop_v2_final.py
mkdir -p .tmp/cell47-final
python3 "$runner" --scenarios docs/research/crypto-prop-v2-lifecycle-20261209/SUPPLEMENTAL_STRESS.json --output .tmp/cell47-final/pinned.json.gz
python3 "$runner" --window prior-2024 \
  --minute-window 2024-04-09:AVAXUSDT --minute-window 2024-04-09:ETHUSDT \
  --minute-window 2024-06-12:ETHUSDT --minute-window 2024-06-12:SOLUSDT \
  --output .tmp/cell47-final/prior-2024.json.gz
python3 "$runner" --window confirmation-2023 --output .tmp/cell47-final/confirmation-2023.json.gz
python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop_v2*.py'
(cd docs/research/crypto-prop-v2-final-20261209 && sha256sum -c SHA256SUMS)
```

The research branch retains the ignition experiments and complete receipts. The clean release branch takes only the selected fallback source preset, provider-preview planner, documentation and tests.
