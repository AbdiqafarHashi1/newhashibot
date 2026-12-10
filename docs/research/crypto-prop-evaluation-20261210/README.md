# $25,000 Crypto Prop Evaluation

**Qualification remains open.** The half-budget portfolio completed both phases on 97 of 116 staggered purchases (83.6%), with five by day 30 (4.3%). Earlier in 2024 it completed eight of 37 (21.6%), with two by day 30 (5.4%). The portfolio with the most fast benchmark completions reached 25 of 116 (21.6%). No tested account met the joint completion, speed, regime and execution requirements. The selected Cell 47 V1 remains the control. [Purchase-level evidence](budget-benchmark-50-base.json.gz) · [Earlier purchases](budget-prior-50-base.json.gz) · [Verification and checkpoint](CHECKPOINT.md)

## Full challenge / completed by day 30

Each cell counts distinct purchases that cleared **both** targets. The denominator includes failed and unresolved attempts. Purchases start every five calendar days with at least 90 days to observe their outcome. Account paths overlap. The benchmark runs from January 2025 to November 1, 2026 exclusive. The earlier period runs from January to October 1, 2024 exclusive. Both are development data. A strict majority requires 59 and 19 fast passes respectively.

| Fixed portfolio | Benchmark, 116 base | Benchmark, 116 adverse | Earlier, 37 base | Earlier, 37 adverse |
|---|---:|---:|---:|---:|
| Guarded Cell 47 V2 | 43 / 19 | 30 / 16 | 18 / 10 | 12 / 5 |
| Guarded V2 plus routed isolated shock | 54 / 20 | 82 / 21 | 8 / 7 | 17 / 10 |
| Four-hour Personal pullback alone | 39 / 16 | 42 / 11 | 6 / 5 | 6 / 5 |
| Guarded V2 plus four-hour pullback | 41 / 25 | 37 / 18 | 13 / 8 | 11 / 9 |
| Routed shock, 100% of available stop budget | 59 / 19 | 97 / 18 | 9 / 3 | 9 / 3 |
| Routed shock, 50% of available stop budget | **97 / 5** | 99 / 3 | **8 / 2** | 7 / 1 |

On the original 20 month-start purchases the base shock route reached 13 / 8, and the half-budget route reached 18 / 1 with two unresolved. The earlier nine month-starts returned 1 / 0 and 2 / 0 respectively. These calendars overlap the rotating starts. The half-budget benchmark base median was 199 days **among completions**. Nineteen benchmark and 29 earlier purchases were still unresolved. The stop budget reserved cash for every open position and a $125 buffer. The four budget scenarios in each period recorded zero modeled terminal loss flags. [Allocation rule](HEADROOM.md) · [Benchmark cohorts and regimes](swing-benchmark.json) · [Earlier cohorts and regimes](swing-prior.json)

Results varied with BTC's direction at purchase. With base costs the shock route completed 13 / 4 on 36 purchases that started after a falling BTC month, 28 / 11 on 48 flat starts, and 13 / 5 on 32 rising starts. Earlier those same categories gave 1 / 1 of 11, 3 / 3 of eight and 4 / 3 of 18. Adding the Personal sleeve raised benchmark base fast completions from 19 to 25 versus guarded V2. Its paired six-start-block 95% interval for the change spans −5.2 to +14.7 percentage points. [Calendar, regime and resampling method](SWING.md)

Even a hindsight choice among these six portfolios at purchase could complete only 43 of 116 benchmark starts by day 30 in base conditions and 38 under adverse conditions. A common choice worked in both conditions on 29 dates. Earlier the corresponding upper bounds were 11, 17 and 10 of 37. This bound applies to choosing one of these six finished policies at purchase. [Start-by-start coverage](purchase-coverage.json)

## Adaptive selection within each phase

**Retain static execution.** Each selector competed against the same five-engine pool at the same opportunity, with unchanged position limits and risk. It could change the next admission while the account was running. Market states used only closed-hour BTC direction, cross-asset breadth and volatility. Online scores could see completed outcomes only after their stated publication lag. The controls and selectors saw 4,187 benchmark offers and 1,823 earlier offers. Collisions occurred at 823 and 350 hourly boundaries respectively. [Frozen selectors](ADAPTIVE.md) · [Realized-exit follow-up](ADAPTIVE_NATIVE.md)

| Selection at each opportunity | Benchmark base, 116 | Benchmark adverse, 116 | Earlier base, 37 | Earlier adverse, 37 |
|---|---:|---:|---:|---:|
| Static pool | 39 / 24 | 40 / 19 | 12 / 10 | 13 / 11 |
| Direction, breadth and volatility rules | 52 / 21 | 41 / 20 | 9 / 5 | 13 / 4 |
| Rank by recent engine returns | 40 / 25 | 41 / 18 | 11 / 10 | 12 / 11 |
| Rank by returns in the current regime | 36 / 22 | 40 / 18 | 10 / 10 | 12 / 11 |
| Regime rank and positive-score eligibility | 28 / 4 | 40 / 5 | 3 / 3 | 3 / 2 |
| Rank by estimated execution friction | 43 / 23 | 30 / 18 | 14 / 6 | 13 / 11 |
| Rank by the engine's realized exits, regime and asset | 41 / 23 | 34 / 16 | 18 / 6 | 11 / 11 |
| Realized-exit rank with selective volatility deferral | 38 / 23 | 32 / 17 | 22 / 8 | 10 / 9 |

Rules raised eventual benchmark base completions from 39 to 52 while reducing early completions from 24 to 21. Their paired six-start-block 95% interval for the change in fast passes was −12.1 to +6.9 percentage points. Restricting eligibility to positive contextual scores discarded 3,131 benchmark opportunities. It left only four fast base completions. Ranking by recent engine results added one fast benchmark pass and lost one under adverse costs. [Benchmark curves, paired estimates and regimes](adaptive-benchmark.json) · [Earlier transfer](adaptive-prior.json)

The second generation simulated a fresh isolated adverse account for each candidate. It published 4,151 benchmark and 1,981 earlier outcomes, including warmup. It priced final and partial exits, actual fees and funding, native stop/target logic and position sizes. The learned rank reordered 602 benchmark and 237 earlier offer batches. The effect on admission was material, but the speed gain did not transfer. On 56 starts censored at year-end 2025 the native selective gate reached 14 / 11 base against static 12 / 9. On 43 fresh 2026 starts it reached 18 / 8 against 21 / 11. Earlier it reached 22 / 8 against 12 / 10. No selector met the cross-period adoption rule. [Native benchmark](adaptive-native-benchmark.json) · [Native earlier](adaptive-native-prior.json) · [Complete label and decision ledger](adaptive-native-benchmark-decisions.json.gz)

The native rank frequently picked the better of two realized outcomes by a small margin. On collisions where every alternative had settled, changing the first pick improved its average realized result by 0.023R in 2025. The average change fell to −0.030R in 2026 and −0.016R in 2024. Counting how often a choice won concealed the cost of the larger losing switches. These are isolated trade comparisons. The purchase outcomes above include competition for capital and loss limits. [Matched decisions and abstentions by year](selection-diagnostics.json)

## Signal research

| Hypothesis | Development and transfer result | Evidence |
|---|---|---|
| Broad spot confirmation of an isolated perpetual shock | Binance/Coinbase confirmed 13 of 99 opportunities in 2025. On the 20 benchmark purchases, base full / early was 13 / 8 for the parent, 10 / 6 confirmed, 11 / 8 divergent. Under combined adversity it was 15 / 5, 4 / 2, 16 / 5. The divergent filter matched the parent's 6 / 4 on 12 purchases censored at year-end 2025 and 1 / 0 on the nine earlier purchases. Parent entries, phase timestamps and terminal flags reproduced both historical controls. | [Protocol](PROTOCOL.md) · [2025](spot-train.json) · [Benchmark](spot-benchmark.json) · [Earlier](spot-prior.json) |
| Entries from measured positioning | Of 24 specifications, one absorption breakout passed discovery with +21.36R base and +18.03R adverse on 180 closes. It returned −15.09R / −17.94R on 139 internal closes and +2.28R / −20.81R on 142 earlier closes. | [Freeze](position-freeze.json) · [Internal](position-internal-screen.json.gz) · [Earlier](position-prior-screen.json.gz) |
| Monthly walk-forward ridge and gradient boosting | None of eight procedures cleared both purged discovery halves and costs. The best base runner produced +36.23R before friction, −2.88R base and −40.31R adverse on 467 closes. | [Training and embargo](WALK_FORWARD.md) · [All fits and decisions](walk-train.json.gz) |
| Two-leg exposure to altcoin returns relative to BTC | Six portfolios priced both legs, funding, staggered fills, stops and residual hedge exposure. The strongest base pair earned +0.17R and lost 3.14R adverse. The unhedged comparison led to three independent one-leg replays. The frozen 24h reclaim earned +6.99R / +7.24R in discovery. It returned −2.05R / −2.04R internally and −3.95R / −7.05R earlier, each on 59 base closes. | [Paired leg receipts](pairs-train.json.gz) · [One-leg freeze](single-freeze.json) · [Internal](single-internal.json.gz) · [Earlier](single-prior.json.gz) |
| US opening auction | Across 247 full NYSE sessions, all four 15-minute breakout/failed-break rules lost after costs. The 1.5R breakout gained +11.53R gross and lost 10.57R base or 20.75R adverse on 102 opportunities. A resting order at the broken range filled 65 base orders (13 partial) and lost 14.91R. Adverse execution filled 55 (28 partial) and lost 23.78R, or 24.78R charging losing shallow touches. | [Market entries](us-open-train.json.gz) · [Resting fills and missed orders](retest-train.json.gz) · [Fill assumptions](RETEST.md) |
| Aave V3 Ethereum forced collateral transfers | Indexed 7,188 WETH/wstETH liquidations against stablecoin debt over the warmup and 2025 discovery interval. Four ETHUSDT rebound/spillover specifications used finalized hours and an additional hour of confirmation. The 24h short spillover gained +6.43R base and +6.68R adverse on 31 closes. The first half averaged +0.357R and the second −0.001R. It failed the declared both-halves gate. No transfer or portfolio allocation followed. | [Protocol](ONCHAIN.md) · [Block ranges, decoded events and orphan exclusions](onchain-train-events.json.gz) · [All four results](onchain-train-screen.json.gz) |
| Liquidation transactions with observed WETH/USDC sales | 599 of 3,689 WETH liquidation transactions in the preselected discovery hours sold WETH on either of two registered Uniswap V3 pools. Even the generous same-transaction attribution reached half the seized WETH in only nine of 86 hours. Only eight of 56 purchases had any such hour in their first 30 days. The mechanism failed the minimum opportunity count before return scoring. | [Prespecified upper bound](DEX_FLOW.md) · [Matching swaps, pool bindings and purchase coverage](dex-flow-coverage.json) |

One R is the risk unit defined by each experiment. Standalone R totals are evidence about an entry mechanism. Only funded, costed account replays with phase resets contribute to full-challenge rates. Every discovery gate, frozen nominee and earlier/later transfer retains its original code and source identity. [Checksum ledger](SHA256SUMS)

## Costs, drawdown and provider terms

The hourly account replay charges 6 bps taker and 5 bps slippage per fill, books the actual funding stream, applies portfolio slots and leverage, and settles each phase. Combined adverse execution uses 7.5 bps fees, 10 bps slippage, another 5 bps on stops, delayed entries and targets, missed signals and lot rounding. The protective sizing model additionally reserves 35 bps on stop fills when calculating available risk. Account histories use Binance USD-M prices and an hourly day-opening approximation.

The original staggered shock route had two base hourly daily-loss flags. Forty one-minute Binance trade/mark archives reproduced the same hourly losses and showed the synchronized guard flattening at 15:26 UTC on March 2, 2025 ($24,729.53), and 16:00 UTC on March 23, 2026 ($24,689.48). No firm flag appeared through the two disputed hours on those minute paths. No first-hour opening or closing trade changed either modeled day-opening balance. The audit covers those two hours' decisions. Exact CFT executable sides, depth, account marks, funding and 00:05 statements remain outstanding. [Both time paths, source hashes and inventories](minute-loss-audit.json)

Crypto Fund Trader publishes the 8% / 5% targets, 5% daily and 10% static loss limits. Its forbidden practices include use of a third-party strategy or one marketed to pass an evaluation. FundedNext's Stellar 2-Step also advertises 8% / 5%, with five trading days per phase. Its EA policy expressly prohibits bots designed specifically to pass prop-firm challenges. The5ers prohibits a third-party EA when other traders open the same trades. No qualifying commercial permission or authorized account statement was supplied. [CFT terms](https://cryptofundtrader.com/terms-and-conditions/) · [CFT FAQ](https://cryptofundtrader.com/faq/) · [Stellar 2-Step](https://help.fundednext.com/en/articles/17255124-stellar-2-step-challenge) · [FundedNext EA rules](https://help.fundednext.com/en/articles/8020763-is-ea-allowed-in-fundednext) · [The5ers rules](https://the5ers.com/faqs/prohibited-trading-practices/)

## Execution handoff

The existing operator CLI now supports a persistent, demo-only `evaluation` command. It latches floating targets, handles partial closes and settlement corrections, waits for a correlated provider review, binds a clean Phase 2 account and stops at confirmed completion. It applies the provider's 00:05 UTC daily anchor and preserves the two internal risk guards. Optional native MT5 certification recomputes each selected Cell 47 entry against exported account policy, bid/ask, instrument mapping, lot grid and terminal state.

Across six historical ten-symbol boundaries in both phases, 14 local drafts matched native direction, costed size, price, stop, target, risk and certified lots. The runner rejected missing, stale, foreign, duplicate and mismatched export evidence. Broker rows and permissions were fixtures. Real demo readiness still requires a qualifying strategy, a compatible provider contract and authorized terminal reconciliation. [Operator contract](../../../v2/execution/prop-multi/README.md#local-cft-evaluation-lifecycle) · [Native entry receipts](native-evaluation.json) · [Checkpoint](CHECKPOINT.md)
