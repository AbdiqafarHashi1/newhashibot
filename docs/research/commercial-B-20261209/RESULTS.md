# Crypto VIP qualification checkpoint

**The channel has no commercially qualified portfolio.** The frozen adaptive rule admitted 1,057 modeled opportunities over 185 Nairobi dates in March–August 2026. At a 15-minute delay, 442 of 1,044 closed reference trades won net. Profit factor was 0.802 and expectancy was −0.0703R per close. Delivery, customer fills and realized subscriber win rate remain unmeasured. The adaptive rule stays offline.

## Adaptive selection against the same static opportunities

Each row below uses the same three fixed entry families, brackets, asset universe, arbitration limits, signed funding and 15 bps cost per side. The regime uses closed BTC return, ten-asset breadth and realized volatility. A model learns daily from matured observations at least 48 hours old. Source selection and the dated next-period input lock preceded the forward acquisition. [Protocol](ADAPTIVE.md) · [December nominee](adaptive-lock.json) · [Forward decision](adaptive-decision.json)

| Policy, March–August 2026 | Admissions per Nairobi day | Net wins / closes | Net win rate | Profit factor | Expectancy per close |
|---|---:|---:|---:|---:|---:|
| Static three-sleeve portfolio | 5.76 | 445 / 1,051 | 42.34% | 0.787 | −0.0761R |
| Pooled ranking without regime | 5.71 | 440 / 1,042 | 42.23% | 0.796 | −0.0726R |
| Regime ranking, frozen candidate | 5.71 | 442 / 1,044 | 42.34% | 0.802 | −0.0703R |
| Regime eligibility alone | 2.01 | 154 / 369 | 41.73% | 0.665 | −0.1161R |
| Regime eligibility and ranking | 2.01 | 153 / 368 | 41.58% | 0.682 | −0.1090R |

| Chronological period | Static win rate / PF | Frozen ranking win rate / PF | Static net R/day | Frozen ranking net R/day |
|---|---:|---:|---:|---:|
| December 2025, selection | 44.5% / 0.812 | 46.2% / 0.847 | −0.418 | −0.323 |
| January–February 2026, previously studied | 55.6% / 1.454 | 54.1% / 1.423 | +0.686 | +0.654 |
| March–May 2026, forward development | 41.4% / 0.736 | 41.5% / 0.751 | −0.538 | −0.498 |
| June–August 2026, forward development | 43.2% / 0.839 | 43.1% / 0.853 | −0.321 | −0.292 |

Ranking improved combined forward returns by 0.0354R per calendar day. The paired seven-day block-bootstrap 95% interval was −0.0213 to +0.0962R/day. The rule lost money in both forward quarters. Gross return averaged +0.0223R, stressed trading costs 0.0918R and funding cost 0.0008R per closed trade. Aligned high-volatility entries went from −0.406R per close in spring to +0.248R in summer. The eligibility-only rule increased zero-admission dates from 3 to 56. Treating those missing opportunities as successful filtering would overstate performance. [Spring ledgers](adaptive-spring.json.gz) · [Summer ledgers](adaptive-summer.json.gz) · [Earlier comparison](adaptive-internal.json.gz)

## Strategy research

- Recovered the branch-only C6 pullback and UTC long studies. C6 made PF 1.94 on 49 November shorts in the retained ten-coin study, and PF 0.61 on the earlier three-coin sample. The UTC basket lost money. The original unavailable worktree could contain additional research. [C6](../crypto-vip-c6-transfer/RESULTS.md) · [UTC return peak](../crypto-vip-utc-peak/RESULTS.md)
- The 266 single-venue trials produced six distinct nominees and 41 September portfolios. Six portfolios made money and zero cleared the joint gates. Premium persistence went from 4.19 modeled admissions/day, 51.9% wins and PF 1.305 in September to 3.26/day, 42.1% and PF 0.770 in October–November. All leave-one-asset-out transfer PF values were below 0.84. [Generations](GENERATIONS.md) · [Transfer ledger and diagnostics](transfer-chosen.json.gz)
- Spot and perpetual order flow contributed 30 additional trials and 14 December portfolios. Spot breadth admitted 4.48/day in January–February, with 129/265 net wins and PF 1.201. The 16 open-interest and crowding trials supplied two nominees and three December portfolios. The two-sleeve inventory selection produced 101/180 net wins, PF 1.262 and 3.08/day in January–February after losing in December. Their static three-sleeve combination is the benchmark above. [Spot flow](SPOT-FLOW.md) · [Open interest](OPEN-INTEREST.md) · [Combined portfolio](overlay.json.gz)
- A genuine two-leg, beta-hedged convergence rule admitted 6.59 pairs/day in discovery. It won 193/485 and lost 0.746R per close under the stressed two-leg model. Opposite-direction continuation also lost. A subsequent funding-only cash-and-carry screen found zero qualifying contract-hours at either 32 or 60 bps across 86,372 observed contract-hours. It did not justify a downstream fill study. [Hedged pairs](PAIRS.md) · [Carry evidence](carry-capacity.json)

## Scanner, Telegram and customer evidence

The actual six-strategy canonical arbitration engine, after June–July warmup, saw 1,487 watches and 175 exact triggers across 2,976 August quarter-hours. All watches missed the quality threshold of 68. The maximum was 64.81. It produced zero channel confirmations and 102 net wins in 174 private reference closes at the engine's 16 bps round-trip charge. All 2,976 price-channel windows were available in the replay. Historical roster membership, rolling turnover and closed candles approximate live ticker availability. [Scanner protocol](SCANNER-AUDIT.md) · [Decision counts](scanner-audit.json)

The implementation isolates shadow state and records compare-and-swap batches outside the customer outbox. The public engine counts net-positive crypto references after modeled cost while retaining TP1/stop price-level reporting. It recovers missing native 15m bars for open references, checks chain continuity, handles clock expiry, and exposes watch deadlines. VIP and the once-daily Free sample release a result only after the corresponding initial Telegram message has a verified receipt. The entitled customer dashboard displays delivered watches, confirmations, cancellations, stops and targets. A dedicated private receiver records provider message IDs, timestamps, uncertain sends and the observed scanner windows. Its offline report counts acknowledged confirmations per Nairobi day and flags missing coverage.

At 15 minutes, 24/31 audited opportunities had sufficient displayed size for a 1,000 USDT entry. Seventeen remained open at the archive boundary, six encountered quote gaps and one had insufficient displayed exit size. Seven could not enter at the observed size. No outcome had an executable complete quote path in that audit. The Binance USD-M daily bookTicker catalog contained no keys for the 30 matching contract-months. A January 2024 control confirmed the listing endpoint worked. The vendor's first-day files and daily depth aggregates cannot establish the missing matched paths. [Quote protocol](QUOTE-AUDIT.md) · [Matched quote evidence](quote-audit.json.gz) · [Catalog check](quote-continuity-catalog.json)

A separate, shorter-horizon experiment used 30 matching aggressive-trade files and the actual timestamped bid, ask and size. There were 7,478 observable five-minute windows, 109 raw confirmed sweeps and 28 with replenishment. At 15-minute arrival, the sweep control admitted 81 and completed 43 quote-based reference positions. Ten won net, with PF 0.296 and −0.355R per close. Requiring displayed liquidity to return cut admissions to 26. Two of 14 completed positions won, with PF 0.077 and −0.491R per close. The remaining 12 had an entry-zone miss, insufficient displayed size or a quote gap. Both mechanisms also lost at immediate arrival. Retire the tested replenishment rule. Whole-market calendar cadence cannot be estimated from these first-day contract samples. [Frozen rule](SWEEP.md) · [Quote paths, adverse exits and size checks](sweep-quotes.json.gz)

## Reproduce and continue

Use Python 3.12.14, numpy 2.3.5, pandas 2.2.3 and Node 24.22.3. Run from the PR checkout with a writable archive cache. The dated roster, all negative outcomes, hashes, decision locks and code revisions are in this directory. Verified inputs include 4,703 distinct exchange archives, 30 quote files and 30 corresponding trade files. This command sequence restores them and reruns the historically frozen evaluators. `--fresh-trials` uses an empty trial cache in a disposable sparse checkout.

```sh
CACHE=/absolute/path/to/vip-research-cache
R=scripts/research/commercial-b
python "$R/acquire.py" --store "$CACHE"
python "$R/premium.py" --store "$CACHE"
python "$R/spot_flow.py" acquire --store "$CACHE"
python "$R/inventory_inputs.py" first --store "$CACHE"
python "$R/inventory_inputs.py" later --store "$CACHE"
python "$R/adaptive_inputs.py" --store "$CACHE"
python "$R/quote_audit.py" --store "$CACHE"
python "$R/sweep_inputs.py" --store "$CACHE"
python "$R/reproduce.py" --store "$CACHE" --fresh-trials
python "$R/verify_evidence.py" --store "$CACHE"
python "$R/scanner_input.py" --store "$CACHE" --out "$CACHE/scanner"
node --import tsx "$R/scanner_audit.ts" "$CACHE/scanner" "$CACHE/scanner-replay.json"
cmp "$CACHE/scanner-replay.json" docs/research/commercial-B-20261209/scanner-audit.json
```

**Continuation checkpoint.** There is no open nominee for promotion. Preserve the static and adaptive folds through September 1, 2026 exclusive as spent development. The carry and replenishment hypotheses are also closed. For a newly recovered strategy ledger, preserve its original parameters and compare it on the matched static dates using the same subscriber simulator and arbitration trace. For the outstanding execution audit, the exact instruments, source days and opportunity IDs are in `quote-inputs.json` and `quote-audit.json.gz`. A new, separately declared contiguous quote source must cover their entry through the original 24-hour deadline with displayed size, especially the 17 archive-boundary cases. Register its source and date coverage before opening it. A complete gated publication replay, prospective delivered-signal cadence and net subscriber results remain prerequisites for commercial qualification. Keep the conflicting November 2026 dates and the final December 2026 holdout sealed. F owns independent confirmation of any future candidate.

The provider transport rehearsal is prepared for a separately authorized private environment. The guarded entry points are `VIP_ARBITRATION_MODE=SHADOW` and `private-shadow.ts --deliver-private --receipts PATH --follow`. It requires a dedicated bot, private operator chat and an isolated shadow database. Read its local SQLite receipts with `shadow_report.py --receipts PATH --scope SCOPE --start YYYY-MM-DD --end YYYY-MM-DD` using exclusive Nairobi end dates. Journal events link to provider acknowledgements through the setup ID. Subscriber net P&L still requires independently observed executable entries and exits. No connected shadow run, paid send, broker operation or merge occurred.
