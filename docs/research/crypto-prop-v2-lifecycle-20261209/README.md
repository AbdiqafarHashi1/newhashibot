# Cell 47 repeat-payout research

**Select V1 for Evaluation. Advance the protected rolling Funded policy to provider-data and isolated demo qualification.** The Funded challenger materially improved cash frequency, first-payout timing and repeat payouts, while surviving all six modeled execution stresses. The thinnest stress cushion was $9.59 above the stricter internal floor. Production readiness still requires actual CFT marks, fills, instrument constraints and payout eligibility evidence. The research package includes an isolated TypeScript accounting and stop-budget reference with shared Python/TypeScript fixtures. The runtime still uses the existing production configuration.

## What improved

All primary rows apply the same modeled CFT 15 entry days or 30 calendar days rule. Amounts are simulated trader cash at 80%.

| Pinned CFT $25k | V1 with waiting | V1 Evaluation + protected rolling Funded |
|---|---:|---:|
| Passed two steps | 10/20 | 10/20 |
| First modeled payout among passes | 10/10 | 10/10 |
| At least two modeled payouts among passes | 1/10 | **8/10** |
| Median from challenge purchase to first modeled payout | 213.50 days | **111.40 days** |
| Standalone monthly accounts that paid | 7/23 | 6/23 |
| Paying months on the continuous account | 3/23 | **7/23** |
| Mean gap between continuous payouts | 320.44 days | **105.39 days** |
| Continuous cash withdrawn | $1,849.13 | **$2,688.10** |
| Continuous ending mark | $23,173.40 | **$23,340.74** |
| Continuous cash plus ending mark | $25,022.53 | **$26,028.84** |
| Continuous marked drawdown | 6.61% | **5.23%** |
| Continuous account survived | Yes | Yes |
| Post-pass internal static stops | 1 | **0** |
| Modeled post-pass firm breaches | 0 | 0 |

The Funded policy increased cash by **45.4%**, added four paying months, and almost halved the median purchase-to-cash time among the ten paths that paid. The V1 transition and signal rules remain in place. The standalone payout target remains unmet.

The paid-month gain comes from three changes working together.

1. Accumulate recent net trade profit across calendar month-end. Use up to 30 days of booked profit since the last debit, require both ≥2% booked profit and ≥2% net liquidatable profit, and check waiting eligibility. Check the projected post-debit reserve above the internal floor, flatten, debit up to 90% of the eligible amount, and retain the remaining profit. A debit clears the eligible ledger and starts a new waiting cycle. The account remains locked until the next calendar month, consistent with the original replay.
2. Screen Funded C1/C6 entries when estimated round-trip commission and slippage exceed 0.12R, using the available opening quote and original stop distance. C2's runner, risk and admission geometry stay intact. The payout policy without this entry screen terminated the continuous account in base conditions.
3. Inside the last 1.25% of starting capital above the internal static floor, budget 25% of the remaining marked cushion and subtract the cost-adjusted liability of existing stops before sizing any new entry. The usual base and protected risks remain the upper bounds. For the modeled lot test, round the final clipped order quantity down and enforce the order minimum.

The isolated Phase 1 C1 short filter improved pinned Evaluation to 11/20 in 29.04 days, with six within 30 days. The raw hybrid reached 11 first and nine second payouts. The same Evaluation change introduced pre-pass daily breaches on staggered starts, the 2024 comparison, and some execution stresses. The pinned pass-rate target remains 12/20. Preserve V1 Evaluation and advance only the Funded leg.

## What still limits the result

- **Stress.** The Funded finalist survived all six execution stresses after moving lot rounding after the final risk cap. Matched V1 survived one. With higher combined fees, spread and stop slippage, the challenger paid five times for **$1,978.59**, versus one payment for **$911.77** and a V1 guard stop. Under the widest slippage case the challenger survived and paid twice, with **$753.68 cash versus $876.47** for V1 before it stopped. The worst modeled cushion was **$9.59** above the internal floor. Checksum-verified one-minute Binance BNB and ADA bars confirmed narrow marks at the two targeted stressed troughs. Neither position's protective bracket was touched in those hours. [Stress and lifecycle comparison](COMPARISON.md) · [Spread trough](minute-spread.json) · [Mixed-friction trough](minute-mixed.json)
- **Historical stability.** In the prior 2024 window, the challenger had four continuous payments and $1,665.03, versus one and $908.49. In the 2023 confirmation quarter, it had two payments and $816.65, versus one and $900.51. Both portfolios survived both periods, and the challenger earned less total cash plus remaining equity in 2023. The 2023 and 2024 windows contain one and three Evaluation starts, respectively. Seven staggered Evaluation starts on the familiar tape produced three passes on both variants and two first payouts on the funded challenger versus one for the matched V1 policy. The benchmark paths share market history, and payout counts depend on follow-up time.
- **Provider and readiness.** Hourly account guards use Binance marks and the modeled 00:00 day snapshot. CFT uses a provider 00:05 balance snapshot and its own trade-day and review rules. The research models its 15-entry-day/30-calendar-day rule and flat-inventory requirement. Review latency, actual partial reward permissions, lot sizes, mark prices, cash release and executable stops need provider verification. The TypeScript fixture establishes agreement on static cash and stop calculations. Provider integration, connected demo fills, pending-order reconciliation, and automatic reward requests remain unverified. No connected demo or live order was sent. [CFT FAQ](https://cryptofundtrader.com/faq/)

## Results and supporting evidence

- [Experiment journal and candidate freeze history](EXPERIMENTS.md)
- [Comparison tables](COMPARISON.md), [all-arm summary](all-arms.csv), and [payout-by-payout ledger](payout-ledger.csv)
- [Finalist parameters](FINALISTS.json) and [supplemental execution scenarios](SUPPLEMENTAL_STRESS.json)
- [Receipt and evidence checksums](SHA256SUMS)

The 20 previous full paths and all 24 funded histories reproduce against the original archived records. The waiting-aware V1 is the fair comparison for the new Funded policy. The original V1 remains available as the exact frozen control. Mission 1 Python passed 175 cases using the retained fixture archive. The new TypeScript parity suite and both Cell 47 native tests passed, as did application typecheck. The TypeScript cash and stop-budget parity test is independent of the two existing broader TypeScript research failures.

## Reproduce on Python 3.12

Run from the V2 checkout. Use the checksum-verified cache in `.tmp/crypto-prop-2step`. Add `--download` on any of the three historical windows only if the corresponding cache is absent.

```sh
export PYTHONPATH=scripts/research/mission1
entry=docs/research/crypto-prop-v2-lifecycle-20261209
out=.tmp/cell47-lifecycle
mkdir -p "$out"
runner=scripts/research/mission1/crypto_prop_v2_lifecycle.py
python3 "$runner" --manifest "$entry/FINALISTS.json" --stress --output "$out/base-stress.json.gz"
python3 "$runner" --manifest "$entry/FINALISTS.json" --stress \
  --scenarios "$entry/SUPPLEMENTAL_STRESS.json" --output "$out/supplemental.json.gz"
python3 "$runner" --manifest "$entry/FINALISTS.json" --window prior-2024 --output "$out/2024-final.json.gz"
python3 "$runner" --manifest "$entry/FINALISTS.json" --window confirmation-2023 --output "$out/2023-final.json.gz"
python3 "$runner" --manifest "$entry/FINALISTS.json" --window staggered --output "$out/staggered-final.json.gz"
python3 scripts/research/mission1/crypto_prop_v2_lifecycle_minute.py \
  "$out/base-stress.json.gz" F-protected-rolling/spread "$out/minute-spread.json"
python3 scripts/research/mission1/crypto_prop_v2_lifecycle_minute.py \
  "$out/supplemental.json.gz" F-protected-rolling/mixed-friction-and-fills "$out/minute-mixed.json"
PYTHONPATH=scripts/research/mission1 python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop_v2*.py'
node --import tsx --test scripts/research/mission1/test_crypto_prop_v2_lifecycle.ts
(cd "$entry" && sha256sum -c SHA256SUMS)
```

The earlier development and ablation receipts identify the policy and same input hashes per run. The reporting command reads those retained receipts alongside the finalists. Use `PYTHONPATH=scripts/research/mission1 python3 scripts/research/mission1/crypto_prop_v2_lifecycle_report.py "$entry"` to regenerate the comparison and CSVs.
