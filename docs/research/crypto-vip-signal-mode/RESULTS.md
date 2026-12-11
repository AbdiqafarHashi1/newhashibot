# Crypto VIP Signal Mode qualification

**Two hourly strategies reached the cadence target in historical replay. Neither the pair nor the broader portfolio qualifies for A++ publication.** Basis shock and spot breadth together produced 1,601 completed subscriber references across 304 Nairobi dates in January–October 2026. At five-minute arrival and 8 bps per side, 756 won net (47.22%), PF was 1.049 and expectancy was +0.0156R per close. The pair earned +25.04R, including six profitable months. At adverse costs its expectancy turned negative. The two strategies are implemented on the existing scanner's private shadow path. The customer release registry has zero entries. [Trade-level source and comparison](flow-verification.json.gz)

## Subscriber performance

The ten USDT perpetuals were BTC, ETH, SOL, 1000PEPE, XRP, DOGE, SUI, ADA, AAVE and TAO. Their membership comes from the May 31, 2025 liquidity snapshot. The primary arm charges a modeled 5 bps taker fee and 3 bps of spread and slippage on each side, plus signed historical funding. Adverse execution raises spread and slippage to 10 bps per side. Subscribers can enter only within ±0.35 of the initial stop distance from the published reference. A pre-arrival stop or target cancels entry. Five-minute paths resolve ambiguous candles stop-first and gap stops to the adverse open. R is the original entry-to-stop distance. Candles approximate execution. Book size, actual subscriber fills and Telegram receipts were unobserved. [Protocol](PROTOCOL.md) · [Original liquidity snapshot](../commercial-foundation/dated-universe.json)

| January–October 2026, implemented pair | Net wins / closes | Closes/day | Net win rate | PF | Net R/close |
|---|---:|---:|---:|---:|---:|
| 5 min, 8 bps/side · primary | 756 / 1,601 | 5.27 | 47.22% | 1.049 | +0.0156 |
| 5 min, 15 bps/side · adverse cost | 725 / 1,601 | 5.27 | 45.28% | 0.927 | −0.0249 |
| 15 min, 8 bps/side · delayed | 749 / 1,584 | 5.21 | 47.29% | 1.063 | +0.0196 |
| 15 min, 15 bps/side · adverse and delayed | 712 / 1,584 | 5.21 | 44.95% | 0.938 | −0.0208 |

The scanner model admitted 1,607 distinct setups (5.29/day). Five primary arrivals missed their entry zone and one had unknown funding. Of the remaining 1,601, 105 reached target, 317 stopped and 1,179 reached the announced 24-hour exit. The target-touch count and net-win count measure different outcomes. On confirmation dates, 259 days had at least four executable, subsequently closed opportunities, 208 had at least five, and nine had zero. The longest losing streak was 15 closes. Maximum closed-equity drawdown was 31.09R. The seven-day block-bootstrap 95% interval for mean net R/day was −0.182 to +0.365. [Admission and cost reconciliation](flow-verification.json.gz)

| Exit month | Jan | Feb | Mar | Apr | May | Jun | Jul | Aug | Sep | Oct |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Pair net R, primary | +25.07 | +17.46 | +5.43 | −9.47 | +4.83 | −9.48 | +1.51 | −9.66 | +19.70 | −20.35 |

## Standalone evidence and portfolio selection

The rebuild repriced ten previous families from retained proposal tapes. It removed the per-direction hourly cap, account sizing and account-level limits. One active reference per coin prevents double counting. Simultaneous opposing confirmations abstain and same-side ties use stable identifiers. Selection uses pooled profitability across June–August and December 2025, with minimum sample sizes. The earlier two-positive-block diagnostic would have selected zero. All ten rows below use five-minute arrival and 8 bps per side. [Selection decision and source hashes](selection.json) · [Ten-month evidence](persistence.json.gz)

| Earlier family | Discovery PF | December PF | Jan–Oct closes | Jan–Oct PF | Jan–Oct net R |
|---|---:|---:|---:|---:|---:|
| Spot/perpetual basis shock | 1.801 | 0.720 | 380 | 1.121 | +12.61 |
| Spot breadth | 1.422 | 0.920 | 1,501 | 1.023 | +10.96 |
| Crowd unwind | 1.329 | 0.526 | 865 | 0.864 | −40.09 |
| Open-interest absorption | 1.431 | 0.986 | 293 | 0.859 | −12.77 |
| Two-venue momentum | 1.534 | 0.443 | 1,063 | 0.869 | −69.13 |
| C6 hourly pullback | 0.935 | 0.285 | 308 | 0.950 | −8.29 |
| Shallow peer retest | 1.132 | 0.390 | 1,147 | 0.871 | −40.14 |
| Spot absorption | 1.224 | 0.659 | 885 | 0.901 | −29.47 |
| Four-hour swing continuation | 1.207 | 0.000 | 100 | 1.196 | +11.90 |
| Four-hour swing pullback | 1.690 | 0.000 | 76 | 0.833 | −11.21 |

The first five families passed the pooled standalone screen and were frozen together. They produced 338/645 net wins and PF 1.323 in discovery, 94/230 and PF 0.679 in December, then 229/416 and PF 1.673 at 7.05 closes/day in January–February. The same five across January–October produced 1,011/2,191 net wins, PF 0.997, −2.03R and 7.21 closes/day. The profitable four-hour continuation remains a comparator at 0.33 closes/day and a 39% win rate. The two hourly strategies used for implementation were chosen after seeing ten-month persistence. Their combined ten-month performance is retrospective. All folds are development or internal transfer. [Discovery](discovery-results.json.gz) · [December](december-results.json.gz) · [Winter](winter-results.json.gz) · [Persistence](persistence.json.gz)

## New entries and market conditions

Each new family used one closed-bar setup, a next-M15 confirmation and a full exit at a structural objective capped at 1.6R. Each row shows completed primary fills and PF with its preregistered H4 condition. A dash denotes an undefined PF, including samples with no losses. [Exact entry definitions](../../../supabase/functions/_shared/vip-engine/signal_mode.ts) · [New-entry decisions](selection.json)

| Entry | Setup frame | June–August 2025 closes / PF | December 2025 closes / PF | January–February 2026 closes / PF |
|---|---|---:|---:|---:|
| Trend midpoint pullback | M30 | 30 / 0.870 | 10 / 1.529 | 23 / 0.350 |
| Repeated range support or resistance test | H1 | 94 / 0.593 | 33 / 0.583 | 63 / 0.526 |
| Session opening-range break and retest | M15 | 164 / 0.631 | 40 / 0.477 | 92 / 0.409 |
| Impulse and inside-flag continuation | H1 | 1 / — | 0 / — | 0 / — |
| Failed multi-day extreme | H4 | 11 / 0.142 | 2 / — | 6 / 0.000 |

In January–February the five new rules combined produced 58/176 net wins, PF 0.411 and −0.517R/close. Removing the H4 filter produced 112/294 wins and PF 0.506. The filter reduced total losses by 0.447R/day, with a paired seven-day 95% interval of −0.025 to +0.975R/day. Both portfolios lost money. None of these new entries qualified for the private pair. [Matched winter comparison](winter-results.json.gz)

For the two profitable hourly entries, one separate BTC H4 rule required balance for basis convergence and directional alignment for breadth continuation. Across 304 dates it cut closes/day from 5.27 to 2.08 and PF from 1.049 to 1.040. Net R/day fell by 0.055, with a paired 95% interval of −0.289 to +0.169. The private pair uses the original conditions. [Routing specification](ROUTING.md) · [Matched routing comparison](flow-verification.json.gz)

One closer target used the preceding 24 complete hourly highs or lows, subject to 0.5R of room. In winter the target-touch share rose from 32/303 to 36/163, but PF fell from 1.507 to 0.657. Pooled calibration PF also fell, from 1.284 to 0.957. The original private bracket and 24-hour time exit retain the measured payoff. Target attainability remains a commercial weakness. [Target specification](TARGETS.md) · [Comparison](target-comparison.json.gz)

## Scanner and subscriber lifecycle

On June 2–30, 2025 the TypeScript hourly evaluators reproduced all 45 basis-shock and 338 breadth confirmations, including direction, time, entry limits, stop and target. The native scanner then matched all 161 combined admissions. It recorded 1,003 conditional watches, 841 cancellations, 15 target exits, 28 stops and 112 timed exits. Six references and one watch remained open at the cutoff. [Native replay reconciliation](flow-verification.json.gz)

The scanner reads same-venue perpetual and spot hours, requires a complete ten-asset panel for breadth ranks, and handles the PEPE contract multiplier. The existing shadow journal isolates research events. Conditional watches identify the next confirming close. Confirmations carry the actionable zone, stop, full target and deadline into Telegram and the entitled dashboard. Free receives one redacted sample per Nairobi day. Results require the matching audience's delivery receipt. The SQL registry is empty and read-only to the scanner role. Release is checked at admission and again before delivery. Pre-existing reference positions retain their original outcome contract. [Scanner](../../../supabase/functions/_shared/vip-engine/runtime.ts) · [Release and receipt handling](../../../supabase/migrations/20261210020000_crypto_vip_signal_mode.sql)

## Reproduction and continuation

From PR #290 with its locked Node dependencies, use Python 3.12, NumPy and pandas. The bounded run restored 188 distinct checksum-pinned archives totaling 31.6 MB compressed. Raw archives stay in the local cache. The committed proposal tapes, scenario summaries, source hashes and selection decision are sufficient to inspect or reproduce the frozen comparisons. New historical entry, regime and target searches stop at this checkpoint.

```sh
R=scripts/research/commercial-b
CACHE=/tmp/hashibot-vip-panel
python "$R/signal_mode_inputs.py" --store "$CACHE" discovery december
for fold in discovery december; do
  python "$R/signal_mode_study.py" candidates --store "$CACHE" --fold "$fold"
done
python "$R/signal_mode_study.py" select
python "$R/signal_mode_inputs.py" --store "$CACHE" winter
python "$R/signal_mode_study.py" candidates --store "$CACHE" --fold winter
for fold in discovery december winter; do python "$R/signal_mode_study.py" report --fold "$fold"; done
python "$R/signal_mode_study.py" persistence
python "$R/signal_mode_flow_check.py" restore --store "$CACHE"
python "$R/signal_mode_flow_check.py" verify --store "$CACHE"
python "$R/signal_mode_targets.py" --store "$CACHE"
python -m unittest discover -s "$R" -p 'test_*.py'
node --import tsx --test --test-isolation=none tests/vipEngine/*.test.ts tests/operations/cryptoVipTenPairScanner.test.ts tests/release1/publication.test.ts
```

All 32 focused Python tests and 27 TypeScript checks passed, including the in-memory PostgreSQL migration, Telegram rendering and receipt-gated Free and VIP results. The web build and frontend and scanner typechecks passed. For a future audit, compare the frozen admissions and price references with independently observed subscriber execution for the identical contract, timestamp and bracket. The final holdouts remain sealed.
