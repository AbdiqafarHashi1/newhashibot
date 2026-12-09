# Independent commercial research missions

## Start each branch

A, B, C and D can start together. E1 and E2 can follow as compute becomes available. F can audit the foundation immediately and takes frozen finalists as they arrive. Forex Prop remains suspended.

From a clone of `AbdiqafarHashi1/newhashibot`, select the **head SHA recorded on the Mission 0 PR**. Set `MISSION0_SHA` to that exact value from the PR or final handoff. All owners use the same SHA, including after a subsequent update to main. Fetch the V2 research object as additional evidence only. Substitute the mission code A, B, C, D, E1, E2 or F below.

```bash
git fetch origin refs/heads/codex/commercial-research-foundation
git cat-file -e "${MISSION0_SHA}^{commit}"
git fetch --depth=1 origin 169c6373fa79ad3ab2a30faf0d34be8777fe3175 27882fb1b8929f4023f6f4feaf0505b2bef53c18
M=A
git worktree add -b "research/commercial-$M" "../hashibot-$M" "$MISSION0_SHA"
cd "../hashibot-$M"
S="$(git rev-parse --path-format=absolute --git-common-dir)/hashibot-research"
mkdir -p "$S" "$S/handoffs/$M"
npm ci --cache "$S/npm" --no-audit --no-fund
```

Use Python 3.11+ and Node 24. In each worktree read the [product matrix](README.md), [data ledger](DATA.md), [discovery and statistics protocol](DISCOVERY.md), [ranked hypotheses and external sources](SOURCES.md) and [checkpoint](CHECKPOINT.md). A and D also need the [provider contracts](PROVIDERS.md). Check historical experiments by running `python scripts/research/foundation/catalog.py > "$S/handoffs/$M/experiments.json"`. Inspect eligible source references with `python scripts/research/foundation/data.py > "$S/handoffs/$M/data.jsonl"`. These commands regenerate views of the existing register and catalogs.

Before examining new data declare **market, inclusive start, exclusive end, purpose and owner** in the shared use ledger. Include warmup and forward label horizons. Share one POSIX cache root directly across these worktrees. Separate machines must synchronize reservations and trial assignments before accessing new dates. Read the ledger before importing another branch's events. The November 27–December 1 reservation has a prior-use conflict, and December 3–31 stays sealed. Limit large legacy scripts to explicit eligible dates. Their old defaults can access previously scored, embargo-overlapping files.

Each owner may invent, replace or combine hypotheses after measuring why the first generation failed. Save a mission-owned `docs/research/commercial-<mission>-<date>/` directory with a protocol, trials including negatives, code/data digests, costed scorecard, failure reasons, figures or machine receipts, resume command and the next distinct experiment. Put new evaluators under mission-owned research paths. Preserve selected profiles, shared fixtures, channel policy and release files. Give F an immutable commit plus input hashes, IDs, timestamps, cost model, dependencies and development intervals. Use a private local fixture to exercise notification and order logic. No external messages, account purchases, broker writes, payouts or activation are part of these missions.

## A · Crypto Prop Evaluation · P0

**Start now, 150–300 configurations where justified.** Use the selected C1/C2/C6 Cell 47 portfolio and protected risk settings as the V1 control. Guarded V2 is a second historical comparator. V1 passed 10/20 with 4/20 at 30 days. V2 passed 11/20 with 6/20 at 30 days. Overlapping cohorts and different phase-reset dates affect both. The 54-cell sizing sweep and the low-fill C5/macro experiments identify two weak directions for further spending. Read the [ceiling receipt](../crypto-prop-ceiling-sweep-20261208/RESULTS.md), [ten-coin input and signal evidence](../crypto-prop-ten-coin-20261208/RESULTS.md) and [pinned V2 final comparison](https://github.com/AbdiqafarHashi1/newhashibot/tree/27882fb1b8929f4023f6f4feaf0505b2bef53c18/docs/research/crypto-prop-v2-final-20261209).

```bash
python scripts/research/foundation/verify.py > "$S/handoffs/$M/references.json"
(cd scripts/research/mission1 && python -m unittest test_crypto_prop_ceiling_sweep)
```

Begin with dated liquid-contract residual continuation conditioned on prior basis and a shorter post-jump acceptance rule. Measure net markouts against beta- and liquidity-matched comparisons. Use completed Binance trade/mark/funding bars and, for execution-sensitive finalists, synchronized index/spot and quote data. Generate entry events on registered development intervals, then add successful independent streams at matched portfolio risk via the existing `crypto_prop_2step_campaign.py` simulator. Keep phase and provider rules explicit. The next generation follows missed opportunities, rejected competing signals or measured first-passage failures. Timing changes alone require a standalone attribution.

Report all-start completion at days 7/14/21/30/60/90, phase durations, eventual completions, internal stops, firm breaches, unresolved starts, capital at risk, fees and repeat challenge cost. Targets are at least 70% eventual and a majority by day 30. Resample synchronized date blocks and test parameter neighborhoods. Send F paired path ledgers, opportunity/slot attribution, a frozen candidate, a no-change decision if it loses, and the provider rights required for any deployment.

## B · Crypto VIP · P0

**Start now, 100–250 configurations.** Freeze the original primary pullback and the three-fixture ten-pair scanner policy. The latter admitted 25 in 26 UTC study days with 16 zero-admission days. At 15-minute delay and 15 bps/side, 11/16 completions won and nine stayed open. The four-source standalone simulation and the 24/109 full-target source replay answer different questions. December 5 arbitration failed its own chronological gates. Read [scanner and constraints](../crypto-vip-canonical-smoke/RESULTS.md), [native arrivals](../crypto-vip-native-5m/README.md) and [arbitration](../vip-arbitration-20261205/RESULTS.md).

```bash
python scripts/research/foundation/campaign.py --store "$S" --limit 1
python scripts/research/foundation/campaign.py --store "$S"
node docs/research/nov-four-source/replay.mjs > "$S/handoffs/$M/four-source.txt"
```

First test liquidity-conditioned continuation/reversal versus a post-market-jump peer-confirmation rule. Repeat the dated membership/turnover procedure at each rebalance for a 15–35-contract study. The single 25-name roster supports the first date only. Use ordered quotes or native 5m bars with explicit intrabar and quote limits. On matched entries measure target-before-stop at 0.5, 1, 1.5, 2R and the original larger target, time to each level, expiry, MFE/MAE and giveback. Carry the best distinct entries into the actual scanner and conditional lifecycle. Split raw, confirmed, selected, publishable, delivered and subscriber-filled events by causal ID. Attribute open-watch conflicts and clustered directions. Preserve deduplication, correlated grouping, cancellation and terminal outcomes.

Report Nairobi calendar days including zeros, both boundary days, median and tail latency, 0/5/15-minute fills, net win/loss/breakeven/open, PF and joint frequency/expectancy. Targets are 4–5 deliverable/day, 65–75% net wins, positive expectancy and PF near 1.5. Test out-of-regime and leave-one-asset blocks. Hand F the event funnel, publication fixture receipts, marked subscriber outcomes and a private Telegram shadow protocol. A simulated admission or post never fills the delivery field.

## C · Forex and Gold VIP · P0

**Start now on covered instruments, 100–250 configurations.** Preserve GBPUSD M15 RSI2, USDJPY H1 band re-entry and XAUUSD M15/H1 momentum or band controls. The newer GBPUSD base replay had PF 0.879 on 12 trades. Gold momentum’s historical PF was 1.44 on 101 decisions. Strict USDJPY produced only 64 warm closes of 874. Existing M1 scalps, the generic round-number reclaim and the October Gold ORB showed material cost or concentration losses. Read the [FX protocol](../mission1-forex-20261203/protocol.json), [forex continuity evidence](forex-control.json) and [Gold control](../edge-evidence-20261127/native-gold-summary.json).

```bash
node scripts/research/foundation/forex-native.mjs > "$S/handoffs/$M/forex-control.json"
node --import tsx --test tests/conditionalSignals/watch.test.ts
```

Start with a session-relative FX strength reversal and Gold retracement near a documented liquidity window. Use DST-aware published fix/auction times, original economic-release clocks, native bids and asks and matched ordinary sessions. Register USD majors, crosses and Gold as a proposed 10–15-instrument roster. EURUSD, GBPUSD, USDJPY, USDCHF, USDCAD, AUDUSD, NZDUSD, EURGBP, EURJPY, GBPJPY and XAUUSD are a starting list pending broker history and spreads. Restrict conclusions to actual restored pairs and dates. Run the separate native export/comparison in the [data protocol](DATA.md) when authoritative historical records are available. Leave continuity intact on unverified rollovers.

Use B's subscriber targets on covered active Nairobi trading days across the **combined** channel. Include zero and missing-coverage days separately, correlated currency legs, news holds, spread at confirmation, ordered outcomes and delay. Compare an individual Gold or FX sleeve and the combined channel through out-of-session and date-block validation. Hand F a symbol/session gap table, raw-to-delivered ledger, loss attribution, private shadow fixture and independent historical-coverage decision.

## D · Crypto Funded and Instant · P0

**Start now, 100–200 configurations across two independent selections.** Freeze the protected rolling Funded control at its existing 2% eligibility threshold, 7/23 continuous paying months, $2,688.10 modeled cash, 105.39-day average payout interval and $9.59 weakest stressed cushion. The V2 ignitions improved time among some payers but lost first-payout conversion or historical cash. Crypto Instant has no qualified payout control. Its initial reference is a no-trade account and its program's exact floor/days/consistency mechanics. Read [provider rules and lifecycle](PROVIDERS.md), [receipt comparison](verification.json) and [selected Funded implementation](../../../scripts/execution/cell47-funded-release.ts).

```bash
python scripts/research/foundation/verify.py > "$S/handoffs/$M/payout-controls.json"
node --import tsx --test tests/execution/cell47FundedRelease.test.ts
```

Funded first tests a low-beta, basis-conditioned sleeve and a separate 5% net monthly-cycle lock. Compare identical entries, costs and post-debit reserve to the frozen 2% policy. Instant first tests staggered, low-concentration opportunities inside its tighter open-loss and consistency rules. Predeclare the 3% research target or actual eligibility threshold, minimum days, split, buffer, HWM and resets. Run both conflicting Bright floor variants. Keep incompatible CFT/Hyro/Bright commercial terms visible. Start on existing trade, mark and funding development data. D may later import timestamped events from A or B and re-score them under both D contracts without changing either upstream plan.

Report first-payout conversion, each cycle's target versus eligibility, 5% Funded and 3%/program-specific Instant attainment, time locked, reserve/cushion, account survival, repeat debits, modeled trader cash and missed payout reasons on uninterrupted capital. Score connected execution separately. Ship two scorecards, replayable cycle state transitions, a ledger of duplicate/partial debit and restart cases, plus separate F decisions. Securing the target stops new risk. Model unmet trading-day or concentration requirements explicitly and retain the locked or ineligible state.

## E1 · Personal Crypto Aggressive · P1

**Start after the P0 worktrees are established and compute permits, 100–200 configurations.** Freeze the 4h primary pullback with a fixed 5R exit, 2% risk and one slot. It returned +39.84% marked in 90 development days versus +63.06% at experimental 3%, with only 15 entries in the 92-day run. The 2% transfer windows were +10.13% and +5.02%. Higher leverage, early breakeven, tested trailing/partials and short-horizon quote scalps failed robustness or protection. Read [growth and transfer](../personal-crypto-doubling-20261207/RESULTS.md), [cost calibration](../personal-crypto-cost-calibration-20261205/RESULTS.md) and [preserved selection](../../../supabase/functions/_shared/personal-crypto-aggressive-demo.ts).

```bash
python scripts/research/mission1/prepare_qualification_b.py
(cd scripts/research/mission1 && python -m unittest test_personal_crypto_30pct test_personal_crypto_doubling)
```

Test market-relative persistence at an independent horizon, then a slower/shorter pairing under matched risk. Use prior-only rankings, dated contract rules, historical funding and venue-specific executable quote and depth checks on Binance and Bybit. The supplied L1 samples calibrate only their observed days. Attribute new filled trades to genuinely incremental opportunities and displaced swing trades. Advance a management variant only after matched entries demonstrate giveback or adverse excursion it can address. Use the existing `personal_crypto_doubling.py` and portfolio/exit replay on bounded dates.

Score 30% compounded monthly, doubling by 90 days, 2–3 qualified trades/day, negative months, subscription-adjusted cash, synchronized floating drawdown, margin/liquidation and venue stress. Validate on rolling paths, withheld chronological folds and degraded fills. Deliver a standalone and joint sleeve comparison plus unchanged-Demo benchmark, exact sizing, cost ledger and separate Binance/Bybit parity blockers for F.

## E2 · Personal Forex and Gold Aggressive · P1

**Start on clean broker data when compute permits, 100–200 configurations.** Freeze XAUUSD M15 momentum/band and native FX controls independently of scanner admission. At $25k/0.25%, October Gold momentum made +1.73% base and +1.47% stress. The $5k February–March combined FX account lost 0.62%/1.50%. Small accounts rejected trades below broker minimum volume. Read the [FX account](../mission1-forex-20261203/RESULTS.md), [native Gold control](../edge-evidence-20261127/FINDINGS.md) and [financing/attribution](../mission1-gold-20261203/RESULTS.md).

```bash
node scripts/research/foundation/forex-native.mjs > "$S/handoffs/$M/broker-control.json"
python scripts/research/mission1/forex_core.py --help
```

Start with observable Gold liquidity-window momentum plus independent cross-currency pressure. Test failed session expansion only where genuine bid/ask history, calendars and contract specs exist. Simulate $500, $5k and $25k capital ladders with minimum lot, volume step, conversion, leverage, spread, commission, historical swap or labeled financing stress, margin calls and gap fills. Use a continuous synchronized ledger and record rejected orders, aggregate currency exposure and protection failures. The public tick feed and target broker can differ. The unavailable USDJPY continuity evidence affects only the dependent rows.

Apply the Personal 30%-monthly/double-by-90-day and qualified-frequency objectives. Compare independent sleeves at matched risk, and split gross returns, financed net returns and post-subscription cash by capital. Use held-forward session blocks with adverse cost and tail-day removal. Deliver the capital-feasibility matrix, trade ledger, native SL/TP, partial fill and restart contract tests, and a target-broker Demo protocol. F decides parity at each supported capital level.

## F · Independent qualification and integration

**Begin the independent audit now.** Open a finalist review only once its owner supplies an immutable package and predeclared decision. There is no discovery grid. Use one frozen decision per candidate/product and a separately authorized independent interval whose non-use is demonstrable. Read [data-use policy](DATA.md), [release and evidence checkpoint](CHECKPOINT.md), [market source registry](registry.json) and the owner's complete negative-trial register. The starting release and controls are identical to the other missions.

```bash
python scripts/research/foundation/verify.py > "$S/handoffs/$M/source-audit.json"
python -m unittest discover -s scripts/research/foundation -p 'test_*.py'
node --import tsx --test tests/execution/cell47Native.test.ts tests/runtime/vipPaperSubscriber.test.ts tests/vipEngine/publication.test.ts
```

Reconstruct decisive stats and time series before looking at new outcomes. Audit data overlap, the maximum feature/label horizon, all attempted families, synchronized costs, cross-sectional membership and pessimistic fill ordering. Compare production and historical entry/no-entry, cancellation, targets, exits, account state and restart on identical IDs. Resolve shared release-check/integration conflicts with the owner of PR #284. Use the existing native MT5/Bybit contracts and event outbox. Write a product-specific evidence decision, divergence ledger, provider-rights disposition, known failure/rollback conditions and a default-off integration PR only for supported candidates. Connected Demo, private Telegram shadow and any commercial release are separate evidence and authorization steps. When performance falls short, retain the best supported alternative and quantify its gap.
