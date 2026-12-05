# Prop expansion · Gold, Silver and the Dow

Retain the existing **Gold H1 momentum** strategy as the lead Prop research comparator. It was the only standalone Gold component with positive after-cost return in both separate Funded observation windows. Do not activate the current Forex preset or replace it with the expanded research basket based on these results.

## Evidence

September–October 2026 inputs covered five markets and 31,846,078 original broker ticks. This includes eight newly acquired native archives for GBP/USD, USD/JPY, XAG/USD and US30, and two reused verified XAU/USD datasets. The October Dow archive had two whole, unique date blocks inverted. The normalizer restores date order and retains all 5,646,417 original observations and each day's row order. Original archive and date-block hashes are in the receipt.

The initial coverage diagnostic required every minute inside M5. Rebuilding observed M5 from real source minutes, with an opening quote from the first minute required, took the seven historical strategies from **2 to 260 confirmed research setups**, all in the Gold components. The existing, unchanged GBP/USD and USD/JPY presets produced zero after their original continuity and strategy gates. The correction is local to the replay. Production feed acceptance remains governed by the existing runtime.

## Matched 1.5× cost results

| Strategy or basket | Sep 8 Challenge account return through cutoff | Oct Funded 30-day return | Oct Funded peak drawdown |
| --- | ---: | ---: | ---: |
| Current two Forex strategies | 0.00%, no entries | 0.00%, no entries | 0.00% |
| Historical seven-strategy bundle | −0.49%, 50 entries | +0.34%, 28 entries | 1.81% |
| Historical bundle plus three new rules | −0.49%, 50 entries | +0.34%, 28 entries | 1.81% |
| Gold H1 momentum alone | +2.90%, 13 entries | **+0.33%, 10 entries** | **1.21%** |
| Gold M15 momentum alone | −4.27%, 35 entries | +1.17%, 33 entries | 2.09% |
| Gold M15 band re-entry alone | −0.06%, 21 entries | +0.67%, 10 entries | 0.99% |

The Gold H1 strategy earned **+0.40%** in the earlier September Funded window, with 0.48% maximum sampled drawdown. The Gold M15 alternatives had a negative earlier window. H1 supplied the most consistent positive result here at 0.25% Funded risk, with insufficient return for the 5% objective. Zero Phase 1 passes occurred across all screened starts and model costs.

- New Gold session rejection: one executable case, losing.
- Silver follows Gold: zero qualified setups.
- Dow opening-range retest: one setup. Current portfolio authority rejected it for missing correlation evidence. A Dow quote and setup alone grant no order or asset qualification.

The outcome points to independently testing Gold H1 before another multi-asset expansion. Test a version frozen from the best existing Gold comparator on a contiguous independently scoped native-quote interval, and compare 30-day Challenge caps, realized monthly net and floating equity with the previously committed pass requirements. Preserve the Gold M15 momentum as a separate benchmark. The current scanner configurations, risk limits and release permissions were not changed. No bought account, demo order or payout was observed.

## Reproduction

The [protocol](PROTOCOL.md) specifies the rules and matching windows. [Corrected replay](replay.json.gz) and [strict-minute diagnostic](strict-minute-diagnostic.json.gz) include input hashes, hypotheses, account outcomes and block reasons. Restore the Gold M1 data from its documented archive receipts. The remaining archives use the exact URLs in the receipts. Normalize them with the repository's Exness acquisition routine. For US30 October use `python3 scripts/research/launch/prepare_prop_dow_archive.py`, which preserves original archive provenance and day bytes.

```sh
node --import tsx scripts/research/launch/prop-expansion-replay.ts \
  .tmp/execution-frontier/data .tmp/prop-expansion-gold .tmp/prop-expansion-replay.json
node --import tsx --test tests/mission2/propExpansionCandidates.test.ts \
  tests/mission2/propCampaign.test.ts tests/mission2/propObserver.test.ts \
  tests/operations/historicalPropPolicyIsolation.test.ts
```

FTMO rules are modeled under their named 2-Step objectives. Data and costs use Exness reference quotes and research assumptions. [FTMO objectives](https://ftmo.com/en/trading-objectives/) · [Gold session price discovery research](https://doi.org/10.1002/fut.21775)

## Same entries, different Funded risk

These are the same H1 Gold entries, periods, costs and account rules with only per-trade risk altered. One position was still open at each cutoff. Account balance includes booked cash and charges so far. Equity also includes the open position's marked P&L.

| Funded risk | September equity / balance | October equity / balance | October peak drawdown |
| --- | ---: | ---: | ---: |
| 0.25% | +0.40% / +0.10% | +0.33% / −0.28% | 1.21% |
| 0.50% | +1.20% / +0.30% | +1.19% / −0.66% | 2.65% |
| 1.00%, historical comparison | +2.95% / +0.86% | +2.91% / −1.40% | 5.52% |

Every size took four entries in September and ten in October. Higher sizing lifted marked equity in these particular windows and magnified October's booked loss. The open trade explains the difference. No tested arm hit 5%, and no guarantee follows from two windows of already inspected market data. Nothing was configured on a live account. [Sizing receipt](funded-sizing.json)

Run the same replay command with `--funded-sizing` and a separate output path to reproduce the six sizing scenarios.

## Gold H1 full-position exit comparison

Same $25,000 starting capital, 0.50% Funded risk, same confirmed signal offers, stops, holding cap and 1.5× modeled costs. Only the profit exit changed.

| Full exit | September balance gain | October balance gain | October closed / open | October sampled drawdown |
| --- | ---: | ---: | ---: | ---: |
| Original | +0.30% ($75.20) | −0.66% (−$164.77) | 9 / 1 | 2.65% |
| 1R | **+1.84% ($459.28)** | **+1.51% ($378.19)** | **14 / 0** | **1.45%** |
| 2R | +0.69% ($172.00) | +1.08% ($269.88) | 12 / 0 | 2.22% |

At 1R the September account had one open position at cutoff. Its booked balance already included charges incurred by then. October finished flat. Any earlier closure can free space for subsequent offers, so account paths diverge while the causal scanner offers remain identical. The new exit offers the strongest booked after-cost returns in both studied windows and is selected for independent confirmation. No scenario met the 5% cutoff. These reused windows and Exness execution assumptions do not establish reliable income or an actual FTMO payout. The 1R is a research exit on the signal's initial price risk. The 0.50% account risk setting is distinct. [Exit receipt](funded-exit.json)

Run the same replay command with `--funded-exit` and a separate output path to reproduce. Preserve the 1R change exactly for a locked, different market interval and compare against the original exit. Confirm firm-specific fill, commission and broker-time accounting before activating an account.
