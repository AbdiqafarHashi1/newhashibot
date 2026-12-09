# Cell 47 Instant and biweekly Funded replay

**Decision.** Retain the protected rolling Funded preview. It produced seven withdrawals and $2,688.10 in trader cash over the 23-month benchmark, with one continuous account and zero simulated firm breaches. All nine Instant variants reached a firm loss limit on the pinned start. All twelve strict higher-risk Funded variants reached the existing internal static stop. The best replacement-funded result depended on paying for two more challenges and passing both.

## Provider terms checked on December 9, 2026

| Program | Public terms | Replay treatment |
|---|---|---|
| CFT Instant | CFT retired sales. The legacy FAQ describes a 10% Withdrawal & Upgrade path and 1:5 crypto leverage. | `CFT-INSTANT-SPEC` models the requested 6% marked trailing floor, 4% daily loss and 14-day rewards as a hypothetical at 5× leverage. [CFT FAQ](https://cryptofundtrader.com/faq/) |
| Hyro Instant | Public materials list 5% maximum loss, 3% daily loss, 2% maximum loss per trade, no profit distribution rule, and an 80% starting split. The first reward needs three qualifying trading days. On-demand rewards require closed positions and at least $25 trader cash after the split. | `HYRO-INSTANT-SPEC` models the requested 6% marked trail and imposed cap. `HYRO-INSTANT-PUBLIC` uses a fixed 5% total-loss floor as a modeling assumption and distinct UTC entry dates as the proxy for qualifying days. It applies the 3% daily limit to equity at 00:00 UTC, with the allowance fixed to initial capital, and applies the published trade-loss warning and second-violation termination. Both Hyro replays use the research engine’s 10× leverage ceiling. [Product](https://www.hyrotrader.com/) · [Risk rules](https://www.hyrotrader.com/faq/rules/what-are-the-risk-management-conditions-at-hyrotrader/) · [Daily loss](https://www.hyrotrader.com/faq/rules/how-is-the-5-daily-drawdown-calculated/) · [Trade loss](https://www.hyrotrader.com/faq/rules/what-is-the-max-loss-per-trade-on-hyro-instant/) |
| CFT 2-Step Funded | Standard reward eligibility opens after 15 traded days or 30 calendar days. | `cft` applies that gate as a calendar/entry-day approximation with liquidation before the modeled debit. Monthly and 14-day policies are research schedules. Approval, account pricing and actual payout latency remain outside the replay. [CFT FAQ](https://cryptofundtrader.com/faq/) |

For the two requested Instant profiles, the trailing floor is the higher of 94% of initial capital and 94% of peak marked equity. At +6% peak profit it pins to initial capital. Withdrawals leave the peak and floor intact. At each 14-day review the simulator can pay realized net profit of at least +2% after executable liquidation, clearing the balance debit against the floor. Reaching +3.5% earlier can close exposure and hold the profit until review. The CFT hypothetical uses 4% of UTC opening balance as its daily loss allowance. The Hyro hypothetical interprets the requested 40% daily cap as 40% of the +2% cycle threshold, or +0.8% of initial capital. A sampled crossing closes exposure and pauses trading for that UTC day. Actual hourly fills can overshoot a cap.

## Instant funding on the pinned $25,000 account

All nine rows stopped at a modeled firm limit. Survival is measured from simulated activation. Cash is the 80% share after trading costs, before the purchase fee. The 14-day and monthly cash averages span the full 699-day observation window, including zero cash after failure.

| Rules | Risk per trade | Days alive | First cash day | Payouts | Paying months | Average payout | Total cash | Cash per 14 days | Cash per month |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| CFT requested | 0.65% | 51.4 | 14.0 | 1 | 1 | $721.29 | $721.29 | $14.45 | $31.36 |
| CFT requested | 0.80% | 30.3 | 14.0 | 1 | 1 | $779.65 | $779.65 | $15.62 | $33.90 |
| CFT requested | 0.95% | 30.3 | 14.0 | 1 | 1 | $709.30 | $709.30 | $14.21 | $30.84 |
| Hyro requested | 0.65% | 50.6 | 42.0 | 1 | 1 | $430.10 | $430.10 | $8.61 | $18.70 |
| Hyro requested | 0.80% | 43.8 | 42.0 | 1 | 1 | $725.74 | $725.74 | $14.54 | $31.55 |
| Hyro requested | 0.95% | 43.0 | 42.0 | 1 | 1 | $858.83 | $858.83 | $17.20 | $37.34 |
| Hyro public-rule proxy | 0.65% | 51.7 | 4.7 | 6 | 2 | $57.32 | $343.94 | $6.89 | $14.95 |
| Hyro public-rule proxy | 0.80% | 51.4 | 4.7 | 6 | 2 | $68.07 | $408.43 | $8.18 | $17.76 |
| Hyro public-rule proxy | 0.95% | 32.5 | 4.7 | 5 | 1 | $67.87 | $339.37 | $6.80 | $14.76 |

The six requested-rule runs all failed on the trailing floor. For example, the 0.80% CFT path paid $779.65 on day 14, which left a $25,000 account balance and a $24,426.56 loss floor. The remaining $573.44 cushion was about 2.9 nominal 0.80%-risk trades. That account reached the modeled floor on day 30.3. All three Hyro public-rule proxies reached the modeled $23,750 static floor. Their extra withdrawals reflect a much smaller published threshold. At 0.80%, the January start earned $58.43 to $108.43 after the $350 to $300 fee.

### Instant purchase economics across dates

Buy one simulated account on each month’s first day from January through December 2025, allow up to 365 days from purchase, and stop on the first firm loss. Across 108 paths, **zero remained alive at day 365**. These windows overlap and share the same market. The historical average is a sample statistic. Provider fees are sensitivity inputs. Hyro advertises a nonrefundable price starting at $169 for an unspecified account size on the public homepage.

| Rules | Risk | Mean cash | Median cash | Zero-cash starts / 12 | Recovered $300 / $350 out of 12 each | Mean net after $350–$300 | Mean fee ROI at $350–$300 |
|---|---:|---:|---:|---:|---:|---:|---:|
| CFT requested | 0.65% | $658.39 | $703.90 | 5 | 7 / 7 | $308.39–$358.39 | 88%–119% |
| CFT requested | 0.80% | $728.28 | $708.94 | 5 | 7 / 7 | $378.28–$428.28 | 108%–143% |
| CFT requested | 0.95% | $624.12 | $711.09 | 5 | 7 / 7 | $274.12–$324.12 | 78%–108% |
| Hyro requested | 0.65% | $552.50 | $708.71 | 4 | 8 / 8 | $202.50–$252.50 | 58%–84% |
| Hyro requested | 0.80% | $538.43 | $705.32 | 5 | 7 / 7 | $188.43–$238.43 | 54%–79% |
| Hyro requested | 0.95% | $638.53 | $363.31 | 6 | 6 / 6 | $288.53–$338.53 | 82%–113% |
| Hyro public-rule proxy | 0.65% | $530.42 | $422.84 | 3 | 7 / 6 | $180.42–$230.42 | 52%–77% |
| Hyro public-rule proxy | 0.80% | $668.59 | $513.13 | 3 | 7 / 7 | $318.59–$368.59 | 91%–123% |
| Hyro public-rule proxy | 0.95% | $627.80 | $315.74 | 3 | 6 / 5 | $277.80–$327.80 | 79%–109% |

Net fee ROI equals trader cash minus fee, divided by fee. All Instant variants also breached on the January 2024 start. On that start the requested CFT paths paid $1,406–$1,552 in two withdrawals. Requested Hyro paid $0–$2,622 across zero to four withdrawals. Public-rule Hyro paid $1,118–$1,612 across 22–23 on-demand withdrawals. The best January 2024 survival was 162 days under requested Hyro rules and 126 days under the Hyro public-rule proxy.

## Standard Funded at +3% per review

The benchmark uses the released protected rolling policy's 0.55% base, 0.25% protected tier, +2% threshold and existing safeguards. It matches the published seven withdrawals and $2,688.099544814414 exactly. Its median monthly cash was $0, and its payouts averaged 105.4 days apart. For the strict active tests, risk falls to 0.60% only once marked equity is more than 4.5% below initial capital. All active tests preserve the existing friction filter, loss-streak cooldown, internal stops, 10% profit retention and post-debit reserve. The +3% threshold applies before retention and the 80% split. The amounts exclude the original challenge purchase, which is already sunk at the funded start.

The cash columns without replacement refer to a single funded account. The final columns replay the $240 challenge each time the policy stops, up to the permitted budget. New funded cash requires passing both V1 evaluation phases. A failed replacement consumes its fee and may use the remaining budget for another challenge. A dash in the gap column means fewer than two withdrawals. Every strict active row reached the internal static guard on the original account, and none reached a modeled firm limit on that account.

| +3% payout rule | Base risk | Payouts | Paying months | Avg gap, days | Days alive | Trader cash | Net after up to 1 replacement | Net after up to 2 replacements |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 14-day, early lock | 0.90% | 1 | 1 | — | 106.2 | $563.65 | $323.65 | $3,906.40 |
| 14-day, early lock | 1.00% | 1 | 1 | — | 105.8 | $622.65 | $382.65 | $2,445.22 |
| 14-day, early lock | 1.10% | 2 | 2 | 28.0 | 102.9 | $1,100.66 | $860.66 | $620.66 |
| 14-day, review only | 0.90% | 1 | 1 | — | 143.0 | $543.98 | $303.98 | $63.98 |
| 14-day, review only | 1.00% | 0 | 0 | — | 154.5 | $0 | −$240 | −$480 |
| 14-day, review only | 1.10% | 0 | 0 | — | 106.2 | $0 | −$240 | −$480 |
| Calendar month-end | 0.90% | 1 | 1 | — | 106.2 | $659.84 | $419.84 | $2,659.94 |
| Calendar month-end | 1.00% | 1 | 1 | — | 105.8 | $729.09 | $489.09 | $1,386.77 |
| Calendar month-end | 1.10% | 1 | 1 | — | 85.5 | $797.49 | $557.49 | $317.49 |
| CFT wait | 0.90% | 1 | 1 | — | 106.2 | $597.17 | $357.17 | $2,251.90 |
| CFT wait | 1.00% | 1 | 1 | — | 84.6 | $562.13 | $322.13 | $82.13 |
| CFT wait | 1.10% | 1 | 1 | — | 84.6 | $614.34 | $374.34 | $134.34 |
| Protected rolling +2% benchmark | 0.55% | 7 | 7 | 105.4 | 699.0 | $2,688.10 | $2,688.10 | $2,688.10 |

- **With the standard CFT wait**, the best strict original account withdrew $614.34 once. The best two-replacement run earned $2,251.90 at 0.90%, below the benchmark. At 1.00%, the two-replacement path earned $82.13 net.
- **With the hypothetical 14-day early lock**, 0.90% generated $3,906.40 net after buying and passing two replacements. The original account and the first replacement both stopped. With two fees charged and zero cash credited to replacements, the original $563.65 leaves $83.65 net. At 1.00%, total net was $382.65 with one replacement and $2,445.22 with two. Waiting for scheduled reviews alone cut the 1.00% original path to zero payouts.
- **With the near-floor cap restored**, all twelve active variants stayed open through November 2026. Each finished within $2 of the $22,875 internal floor. The best cash on this start remained $1,100.66, and standard CFT variants still paid only once. The cut in risk preserved the modeled account while leaving almost no headroom.
- **At matched 0.55% with the +3% target**, the four schedules all survived the pinned start. The strict 14-day review and month-end schedules paid zero, early lock paid $781.29 once, and the standard CFT wait paid twice for $1,124.85. The current +2% protected rolling policy paid $2,688.10.
- **Starting one year earlier changed the cash materially.** On 2024 alone, the CFT-wait 0.90% and 1.00% strict accounts survived and paid $5,064.78 and $5,244.04 across seven payouts each. Starting that same account in January 2024 and carrying it through the full 35-month tape, they paid $5,662.13 and $5,801.15 across eight payouts before stopping after 472 and 445 days. The 0.55% benchmark survived all 35 months and paid $2,428.96 on that start. The larger-risk variants offered upside on the favorable start, with material sensitivity to start date and finite survival.

## Data and execution

- Primary window January 1, 2025 to December 1, 2026 exclusive, or 23 completed calendar months. Calendar 2024 and a 35-month start in January 2024 extend the check. October–December 2023 archives initialize 2024 signals. The 2025 boundary preserves frozen benchmark indicator initialization and the original pinned signals. December 2026 is outside the completed monthly archive.
- Ten Binance USD-M symbols are BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT, BNBUSDT, DOGEUSDT, AVAXUSDT, LINKUSDT, SUIUSDT and ADAUSDT. The replay runs the pinned C1, C2 and C6 signals, two slots and one altcoin max with 1h trade and mark-price bars, variable historical funding, 6 basis points taker fee and 5 basis points slippage per side. Binance checksums validated 1,150 inputs, including ten daily mark-price supplements. The 790 input records of the frozen 23-month benchmark are identical.
- Payouts and new peaks use sampled executable quotes and synchronized opening/closing marks. The adverse bound can combine extrema within the same hour that occurred at different times. Stops, funding, approvals, instrument min/max quantities and provider equity snapshots would require provider-side fill and mark evidence for qualification. The study uses the modeled internal protections and trade geometry. The reported probabilities are historical frequencies.
- The replacement test reruns both V1 challenge phases on the same market after an internal stop or modeled breach and charges $240 for each modeled purchase. It starts the next attempt at the next hourly decision and provides no fee refund, vendor credit, processing time or extra market delay. Actual replacements could take longer.

## Reproduce

From branch `codex/crypto-prop-instant-test`, with Python 3.11+ and the checksum sidecars in `.tmp/crypto-prop-2step/`, run:

```sh
python3 scripts/research/mission1/crypto_prop_instant_biweekly.py
python3 scripts/research/mission1/crypto_prop_instant_biweekly_report.py
PYTHONPATH=scripts/research/mission1 python3 -m unittest test_crypto_prop_instant_biweekly test_crypto_prop_ceiling_sweep test_crypto_prop_ten_coin test_crypto_prop_multi_firm test_crypto_prop_2step_campaign
(cd docs/research/crypto-prop-instant-test-20261209 && sha256sum -c SHA256SUMS)
```

Append `--download` to the replay command to restore missing checksum-verified archives from Binance. The reproducible evidence includes the [complete replay and input hashes](receipt.json.gz), [all 38 policy summaries by window](account-summary.csv), [fixed-period cash ledger](pinned-payout-periods.csv), [purchase fee sensitivity](instant-fee-sensitivity.csv) and [replacement scenarios](active-replacements.csv). Forty-two relevant tests passed. An independent rerun reproduced the compressed receipt byte-for-byte. The 38 policies and replacement paths are research-only.
