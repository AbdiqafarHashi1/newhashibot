# Forex Prop redesign, Challenge-to-reward and Instant

The redesigned portfolios did not establish a repeatable Challenge-to-payout path or consistent 10% Instant payouts. Keep them as research evidence. The older seven-strategy Forex/Gold portfolio passed several 2025 starts and failed to repeat the full path in June–October 2026.

## What was tested

The campaign uses April–October 2026 and 71,443,410 native bid/ask observations across 28 Exness Raw Spread archives. The count includes three FX pairs and the separate XAUUSD comparator. April–June is the development range and July–October is chronological transfer for the new rules. Many account runs share dates, signals or prices. Counts across risk and management variants are therefore scenario counts rather than independent pass probabilities.

| Round | New comparisons | Main outcome |
| --- | --- | --- |
| Intraday rules | Four entry families, fixed exit, close-confirmed profit lock, and partial exit with break-even. 144 account scenarios. | No pass in 56 Challenge starts. The best stressed development entry/exit averaged −0.185R. A sweep with a profit lock averaged about +0.002R on transfer after losing in development. |
| Multi-session swings | Five-session channel breakout and daily-trend pullback, FX-only and FX/Gold arms, fixed versus partial exits. 160 scenarios. | No pass in 80 strict FTMO Challenge scenarios. FX/Gold reached +9.41% marked in development, and the strongest transfer Challenge arm was +0.54%. The best booked result on a separate transfer Funded month was +1.32%, from the mixed portfolio. |
| Cost-aware models | Frozen ridge and monthly expanding boosted trees. 96 account scenarios. | Ridge selected four transfer trades totaling −1.11R stressed, and boosting selected zero. No pass in 32 Challenge scenarios. |
| Historical portfolio retest | The canonical seven Forex/Gold configurations, two risk levels, matched evaluation banking and separate +5% Funded cutoffs. 42 scenarios. | One of 20 Phase 1 passes, zero completions of Verification and two of ten +5% Funded target attempts. |

Break-even and profit banking were tested as execution and sizing policies. Risk was set before each run. Wider stops, missed entries, funding costs, withdrawals and the loss floor remained in the account path. The seven-month research windows do not establish a promised success rate.

The additional 8%/5% numerical scenario used five entry days per stage and a 21-day first-reward wait. One of 80 starts reached Verification. It was the combined FX/Gold development arm at 0.8% evaluation risk, after about 78.7 days. It finished Verification at −0.35% with no pass or first reward. No transfer start completed Phase 1. This uses numerical [Stellar 2-Step objectives](https://fundednext.com/cfds/stellar-2-step) on the same reference account model, with provider-specific execution and EA terms outside the claim.

## First reward and recurring Funded results

- The old 2025 strict 10%/5% scenario at $25,000, 0.50% evaluation and 0.25% funded risk went through both phases in **8/12 overlapping starts** and reached the modeled 2% first request in the same eight. Among completed paths, median funding was **72.6 calendar days** and the first request was **97.8 days** from Challenge start (80.3–108.5). Four starts remained unresolved. These are saved historical results. [Earlier evidence](../prop-solution-20261113/RESULTS.md)
- None of the 2026 rounds completed both Challenge stages. Time from Challenge start to first payout remained unobserved for every later start.
- A separate July-start already-funded FX pullback with partial exits qualified for a small first modeled request around day 49 from account start. On the 0.25% variant the eligible trading profit was $83.20, about $66.56 at the default 80% share. Allowing four weekdays for planning gave about day 56. The four-month replay finished −3.82% marked before any modeled debit. This illustrates why first eligibility and recurring income require separate measures.
- Official FTMO terms allow a request from day 14 after the first trade on the funded account, with flat positions and no pending orders. Review and payment can add business days. FTMO's standard 2-Step share is 80%. [Withdrawal rules](https://ftmo.com/en/faq/how-do-i-withdraw-my-profits/)

### Seven-strategy portfolio on June–October 2026

The canonical scanner produced 116 confirmed signals across GBPUSD, USDJPY and XAUUSD. Gold supplied 85, which makes this portfolio a mixed-market benchmark. The strict Challenge assessment used 20 monthly-start scenarios. The only Phase 1 pass came from the October 1 start at 0.8% evaluation risk. It took 29.5 days, ended the stage at +10.33%, and had zero Verification entries before the observation boundary. At 0.5% evaluation risk the best ending return was +8.69%. All five banking runs matched the parallel 4% daily and 8% total guard controls. The early banking trigger fired zero times, so the test found no opportunity to benefit from it.

Funded account results below are booked returns from separate $25,000 month starts. The target arm stops trading when executable liquidation can realize +5%. All cases use 1.5× modeled execution costs.

| 2026 month | 0.25% funded, ordinary exit | 0.50% funded, ordinary exit | 0.50% funded, +5% lock | Request and illustrative cash date for the lock |
| --- | ---: | ---: | ---: | --- |
| June | +0.03% | +1.27% | +1.27% | Target missed |
| July | −0.82% | −1.74% | −1.74% | Target missed |
| August | +0.77% | +2.46% | +5.13% | Aug 17 request eligibility, Aug 21 estimated, $1,026.36 at the default 80% reward share |
| September | −0.69% | −1.41% | −1.41% | Target missed |
| October | +2.99% | +6.10% | +5.04% | Oct 27 request eligibility, Nov 2 estimated beyond the observation boundary, $1,008.15 at 80% |

The 0.25% lock missed in every month. The August lock preserved a gain that otherwise finished the standalone month at +2.46%. It reduced the standalone October finish from +6.10% to +5.04%. On the continuous June-start accounts, the ordinary-exit variants ended the five months at +1.49% and +5.74%, respectively, before any reward debits. Both first qualified to request a reward on June 24, about day 24 from the simulated funded start. Those were possible requests on accounts initialized as Funded. None came from a completed Challenge in this round.

## Instant and the 10% cash objective

On $25,000, the cash goal is $2,500 each month. At a 90% reward share, that needs $2,777.78 in eligible profit (11.11% of account size). Under the FTMO model where the full gross profit is debited, the gap from a closed-balance high to its trailing loss floor is at most $2,500. A single debit at that size would pay $2,250 before reserves and leave the account at its loss floor. With the campaign's additional $750 cushion, the maximum modeled single cash claim is $1,575 (6.3%). Two requests in one month are a separate sensitivity conditional on the actual provider contract and earning sufficient profit between claims.

FTMO Instant also requires the best day to be at most 30% of the relevant net profit. IF Micro Pro offers a separate 6% static-loss alternative with 4% daily loss, 5% minimum profit and a 15% best-day constraint. At the assumed 80% share, IF Micro Pro would need 12.5% eligible trading profit for 10% cash. The lower consistency threshold requires at least seven positive days within a claim cycle even before any losing days are counted. The best booked Instant month in the tested intraday rounds was +1.87% trading return and no tested Instant arm at either firm earned a modeled reward. No model reached the 10% cash objective. Historical FTMO restricted-news coverage and the exact recurrent provider contract remain unverified. [FTMO Instant terms](https://ftmo.com/en/trading-objectives/) · [IF Micro Pro terms](https://instantfunding.com/help/if-micro/)

## Reproduction and scope

The execution model uses native broker quotes and modeled slippage/commissions. Swing carry remains a fixed scenario reserve. The quote-gap fix in the historical Prop runner now handles a real closed bar even when the next opening quote is missing or falls outside the requested window. The regression test checks the actual stop/target path without creating a substitute quote. The change affects historical research only.

- [Intraday protocol](PROTOCOL.md), [account receipt](receipt.json.gz), and [trade ledger](trades.json.gz).
- [Multi-session protocol](SWING-PROTOCOL.md) and [account receipt](swing-receipt.json.gz).
- [Walk-forward protocol](WALK-FORWARD-PROTOCOL.md), [account receipt](walkforward-receipt.json.gz), and [trade ledger](walkforward-trades.json.gz).
- [Seven-strategy transfer account receipt](legacy-receipt.json.gz). The scanner digest and 18 individual source hashes are included.

Prepare the original April–May GBPUSD, USDJPY, and XAUUSD inputs as shown in the [spring transfer](../forex-prop-apr-may-20261207/RESULTS.md). Use the same acquisition script to prepare EURUSD April–October and GBPUSD, USDJPY, and XAUUSD June–October in `.tmp/prop-redesign/<SYMBOL>`. Raw source URLs and SHA-256 values are included in the receipts. The Python forecast run used NumPy, pandas and scikit-learn 1.8.0.

```sh
python3 scripts/research/launch/forex_prop_redesign_campaign.py
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 scripts/research/launch/forex_prop_redesign_walkforward.py
node --import tsx scripts/research/launch/forex-prop-redesign-swing.ts
PYTHONPATH=scripts/research/launch python3 -m unittest -v test_forex_prop_redesign_campaign
(cd research/ftmo-instant && python3 -m unittest -v)
node --import tsx --test tests/mission2/{propCampaign,propObserver,propSpeedStudy}.test.ts tests/operations/{historicalPropPolicyIsolation,automaticPropContext,mt5Routing,mt5ManagedHandoff}.test.ts
```

For the older portfolio, put the May–October inputs and matching manifests for GBPUSD, USDJPY and XAUUSD into `.tmp/prop-redesign/legacy`. May is warmup only. `run-frequency-audit.ts` accepts the saved checkpoint for an interrupted canonical scan.

```sh
ids=$(node --import tsx --input-type=module -e "import {PROP_STRATEGY_BUNDLES as s} from './supabase/functions/_shared/prop-strategy-bundles.ts'; console.log(s.ALL_TESTED.ids.join(','))")
node --import tsx scripts/research/run-frequency-audit.ts \
  venue=exness symbols=GBPUSD,USDJPY,XAUUSD months=2026-05,2026-06,2026-07,2026-08,2026-09,2026-10 \
  frames=5,15,60,240 start=2026-06-01T00:00:00Z end=2026-11-01T00:00:00Z \
  data=.tmp/prop-redesign/legacy out=.tmp/prop-redesign/legacy/scan.json balances=25000 risks=.5 \
  leverage=30 commission=3.5 slippage=.5 dailyCarry=.0001 checkpointEvery=21600 "strategyIds=$ids"
node --import tsx scripts/research/launch/forex-prop-redesign-legacy.ts \
  .tmp/prop-redesign/legacy docs/research/forex-prop-redesign-20261207/legacy-receipt.json.gz
```
