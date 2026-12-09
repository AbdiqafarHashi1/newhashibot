# Mission F and E2 handoff

**Status on 9 December 2026.** Research-only comparators. The three-Gold subset is the strongest defensible alternative at base five-minute arrival over the three ordered-quote reviews. It generated 219 fills in 79 weekdays, 126 wins, +25.71R and PF 1.31. At a fifteen-minute arrival it generated 137 fills, +6.16R and PF 1.12. The four-rule combined channel averaged 4.10 five-minute fills per day, with 53.7% net wins and PF 1.10. At fifteen minutes it fell to 214 fills, 111 wins and −0.28R. Keep both as comparators. No independent candidate earned a paid release. E2 may reuse the price evidence after applying its own account, broker and execution requirements.

### Immutable checkpoints

| Purpose | Git commit |
|---|---|
| Merged Mission 0 base | `76deba234d8186d655a895173778074f6d48e605` |
| Instrument, outcome and timing declaration | `f47afcf2cfb581cacb16afcb66e126bae1a3286c` |
| First generation code and 128 declarations | `e11d41dd14f6a7b2bda2f32ce1da8854ce25d204` |
| Second generation before scoring | `b67c39bf7b86bb22eac87b55e2800ce85e302781` |
| Third generation before scoring | `7a1c9d217a9d662b2e065f2f517bd33c3e50beb2` |
| Shortlist before September | `fa4bf76a60f0058b8a7604440e82322166763fdd` |
| **Frozen strategy and portfolio parameters before October** | `7bbe0f510ee3115d8062d26fcf8c6e4c11223373` |
| Subscriber waiting rule before April–May | `30401f0059d66fffde31ba2870794a79cee1b1f8` |
| Financing audit, tested Gold definitions, cross-venue declaration | `9a62b75fcbb60eb4c4b633ec9b9916980007f5aa` |
| Publisher sensitivity before opening July | `d8815cd915f7c3bd02129a01cc18ee0f60ebc653` |
| **Complete candidate code, July results and trade receipts** | `f348b52d5a5d6fed1b8955898c1265b695267bb9` |
| Final normalized source used for the checksum and replay verification | `bfbea6c6736e460ec80761ae903a6b8d0c03d0f6` |

The branch is `research/commercial-C`. The history above distinguishes the original selection from later audit corrections, market data additions and report generation. The Git change boundary is the merged base. Source and code checksums are relative to the repository root. [File digests](SHA256SUMS) · [Draft PR](https://github.com/AbdiqafarHashi1/newhashibot/pull/289)

### What to open

| Question | Evidence |
|---|---|
| How many trials lost or never traded? | `g1-discovery.json.gz`, `g2-discovery.json.gz`, `g3-discovery.json.gz` retain each definition, identity, gate, time-ordered base/stress receipt and monthly return. `as-screened-g1-discovery.json.gz` preserves the original financing assumption. |
| How did the shortlist and portfolio freeze? | `shortlist.json`, `shortlist-selection.json.gz`, `freeze-record.json`, `frozen.json`, `frozen-review.json.gz`; the prior commit preserves every as-selected trial ID. |
| Can each setup and exit be reconstructed? | `discovery-excursions.json.gz` contains per-trial watch/confirmation clocks, side, entry, initial risk, excursions, latency, costs, expiry state and ordered target ladder. An unavailable observation is null. `events-*.json.gz` retains each finalist's reference and all accepted/rejected identities. `ticks-review`, `ticks-transfer` and `ticks-july` contain original ordered-quote decisions, execution sides, arrival timestamps, pre-slippage exits and exit-time bounds. |
| Where are participation, money and uncertainty? | `qualification.json`, `score-*.json.gz`, `multiplicity.json`, `ranking.json`, `july-publisher.json.gz` and the [readable scorecard](SCORECARD.md). New intervals have separate donor/publisher identity and cost scenarios. |
| Which credentials or real deliveries were used? | None. `six-module-funnel.json.gz` exercises the actual state machine offline, `preview-replay.json` exercises the opt-in definitions and watcher, and the PGlite tests exercise the actual SQL transaction and outbox. No connected Telegram or broker customer receipt exists. |
| Which data can another mission reuse? | `data-manifest.json` for the first 84 Exness archives, `july-inputs.json` for the next 14, `histdata-*.json` for the five dated second-publisher archives, `alternate-coverage.json` and `yen-alternate-control.json` for the separate USDJPY simulation. The per-phase `execution-identities.json` pins market inputs, simulation code, timezone files, runtime versions, freeze and output hashes. All seven Exness calendar months are development. Prior cross-environment use is unknown. |

### Reproduction from the repository root

Node 24.22.3, Python 3.12.14, NumPy 2.3.5, pandas 2.2.3 and scikit-learn 1.8.0 produced the receipts. Use a clean checkout of the PR head for the evidence index and commands below. The immutable candidate checkpoint above supplies its historical strategy and simulation code. Use the repository lockfile for Node dependencies. The first three commands use only retained evidence after dependencies are available.

```sh
sha256sum -c docs/research/commercial-C-20261209/SHA256SUMS
python scripts/research/commercial-c/verify.py
python scripts/research/commercial-c/scorecard.py
```

The optional figure uses Matplotlib 3.10.8 and can be reproduced with `python scripts/research/commercial-c/figure.py`.

For a price replay, make the original archives available to the research cache or use the bounded retrieval commands below. Exness ZIPs and normalized arrays stay in `.tmp/commercial-c/quotes`. Existing committed hashes are checked before use. The scratch directory is disposable. A different input or algorithm obtains a different foundation trial identity. On replay, a change in historical outcome raises an error and leaves the prior receipt intact. The original selection commit remains the authority for its own historical decision.

```sh
npm ci
C=scripts/research/commercial-c
S=.tmp/commercial-c
mkdir -p "$S/quotes"
python "$C/quotes.py" --months 2026-02 2026-03 2026-09 2026-10 2026-04 2026-05
node scripts/research/foundation/forex-native.mjs > "$S/forex-control.json"
cmp "$S/forex-control.json" docs/research/commercial-foundation/forex-control.json
python "$C/bridge.py" discovery --scanner
python "$C/bridge.py" selection
python "$C/bridge.py" review
python "$C/bridge.py" transfer
python "$C/inventory.py"
python "$C/study.py" run --generation g1
python "$C/study.py" run --generation g2
python "$C/study.py" run --generation g3
python "$C/study.py" run --period selection --generation shortlist
python "$C/study.py" run --period review --generation frozen
python "$C/rank.py"
python "$C/excursions.py"
python "$C/score.py"
python "$C/ticks.py" review
python "$C/ticks.py" transfer
python "$C/histdata.py" gold-probes
python "$C/histdata.py" yen-rollovers
python "$C/histdata_audit.py"
python "$C/yen_alternate.py"
python "$C/july_inputs.py"
python "$C/histdata.py" gold-july
python "$C/july.py"
node --import tsx "$C/preview.mjs"
python "$C/qualification.py"
python "$C/identities.py"
python "$C/scorecard.py"
python "$C/verify.py"
```

The original public Dukascopy transport attempts are preserved in `alternate-venue.json` and `cross-venue-input.json`. Transport responses can change. `verify.py` reconciles all 247 trials, the frozen parameter selection, individual price identities, 833 selected opportunities, and each reported scenario's fill, win and net R totals without needing fresh network data. The final source-text verification re-read all 98 Exness archives and reproduced every recorded economic outcome in the 247 discovery trials, 13 September selection runs and four October frozen runs under fresh identities. [Original-to-reproduced plan hashes](reproduction.json)

### Implementation and verification

The two Gold research definitions have version `1.0.0` and opt in through `watchedStrategyCatalog([], [], 'mission-c')`. They require explicitly identified Exness BID/ASK bars. The default catalogue omits them, even when unrelated active release rows are present. The paid publishing contract rejects their strategy IDs. The candidate event carries a stable watch identity and a separately timestamped confirmation, zone, stop, target, entry deadline, session, ATR, trend and reason. Published reference prices stay under the canonical workers' authority. The legacy evaluator contract uses a point trigger and retains the wider manually executable zone in structured evidence. The canonical watcher can create WAITING or ACTIVE reference states after its separate gates. Its reference fill and chase rules differ from the simulated manual subscriber's bid/ask arrival. A customer-facing FX subscriber-paper route remains unqualified. [Strategy implementation](../../../supabase/functions/_shared/commercial-c-gold-preview.ts) · [Canonical catalogue](../../../supabase/functions/_shared/watched-strategy-catalog.ts) · [Publication worker](../../../supabase/functions/_shared/canonical-publication-worker.ts)

The two implementations reproduced 632 closed confirmations with independently matched entry, stop and target geometry across all five periods. In October 88 matched, of which 84 passed the canonical watcher gates in the isolated historical research fixture, producing 40 WAITING and 44 ACTIVE references. Two candidates failed history, one failed abnormal-market context and one failed cost/geometry. These were internal plans; no new paid release or live publication was authorized. The SQL integration fixture covers a Gold conditional watch, confirmation, stale version rejection, locked Free preview and paired losing terminal outcome. The transport is local. [Canonical preview replay](preview-replay.json) · [Postgres outbox fixture](../../../tests/vipEngine/publication.test.ts)

Focused suites passed **37 Node tests, nine subscriber/source Python tests and nine foundation Python tests**. The Gold preview also passed a TypeScript type check. The exact test names and reconciled counts are retained in the [test receipt](test-results.json).

```sh
node --import tsx --test --test-isolation=none --test-reporter=tap \
  scripts/research/commercial-c/preview.test.mjs scripts/research/foundation/forex-native.test.mjs \
  tests/conditionalSignals/referenceOutcome.database.test.ts tests/conditionalSignals/watch.test.ts \
  tests/runtime/vipPaperSubscriber.test.ts tests/runtime/vipPaperOutcomeRunner.test.mjs \
  tests/vipEngine/engine.test.ts tests/vipEngine/publication.test.ts
python -m unittest discover -s scripts/research/commercial-c -p 'test_*.py' -v
python -m unittest discover -s scripts/research/foundation -p 'test_*.py' -v
node_modules/.bin/tsc --noEmit --target es2023 --module esnext --moduleResolution bundler \
  --allowImportingTsExtensions --skipLibCheck supabase/functions/_shared/commercial-c-gold-preview.ts
```

### Next evidence and private connected shadow

The evidence does not justify another threshold search on these periods. The next USDJPY action requires an exact same-server historical BID export. From an already connected **demo, data-only** MT5 terminal, with the actual server and suffixed symbol recorded, use the frozen February–March exporter and comparator. Supply the file's independently recorded SHA-256. Quote-session metadata at the two disputed rollover slots and the March 8 reopen is valuable even where native chart candles exist.

```sh
python scripts/research/foundation/export_mt5_rates.py --server "$REFERENCE_SERVER" \
  --symbol USDJPY --broker-symbol "$REFERENCE_SYMBOL" --output "$EVIDENCE_DIR/usdjpy-h1.json"
node scripts/research/foundation/forex-native.mjs --symbol USDJPY --server "$REFERENCE_SERVER" \
  --broker-symbol "$REFERENCE_SYMBOL" --native "$EVIDENCE_DIR/usdjpy-h1.json" --sha256 "$EXPORT_SHA256"
```

For a further **research** generation, obtain timestamped, source-identified GC futures top-of-book updates and the applicable historical contract calendar, then preregister a matched quote-pressure test on an approved, unused development block. Use the front contract selected from information available at the prior session close and both exchange/receive timestamps. Keep the unchanged three-Gold portfolio as the reference, leave contract-roll and stale intervals explicit, and require a measurable improvement on five- and fifteen-minute net outcomes. HistData's unidentified underlying provider cannot answer that venue-specific question. Supply the access entitlement or a legally shareable dated export before pricing this experiment. Mission F owns any independent date reservation.

For a separate **future authorized private Telegram verification**, use this procedure.

1. Record the owner-approved isolated database, test bot and two private test chat IDs, one for `vip_forex_gold` and one for `free`. Verify the recipients and source IDs against an allowlist in the isolated harness. Keep service tokens on the worker. Use previously agreed non-reserved forward dates, retain every scheduled Nairobi weekday, and freeze the strategy and fee versions before starting.
2. Capture read-only MT5 feed identity, dated historical/forward contract specs, closed-bar times, bid and ask observation times, verified economic-calendar snapshots, DXY freshness and scanner heartbeat. Start the current arbitration engine in SHADOW and record effective mode and settings. Replay the opt-in candidates only in the isolated research catalogue. Log watch ID, cancellation/expiry reason, confirmation, selection, publication eligibility and each rejection. A fail-closed check or a missing input stays in the ledger.
3. Use the existing authorized synthetic fixture family in the private transport harness to exercise canonical watch, confirmation, invalidation, expiry, primary target, stop and time expiry. Verify the Free message omits entry, stop and target. Paired Free outcomes must also include losses. Record the outbox ID, destination, attempt timestamps, sanitized Telegram acknowledgement, chat/message ID and any provider error. Retry an idempotent event and restart the worker. Verify the compare-and-set version and exactly one acknowledged message per expected private destination.
4. For each recoverable private receipt, measure first actionable BID/ASK at receipt, +5 and +15 minutes. Track unresolved paths, entry-zone misses and late invalidations. Aggregate only actual actionable private receipts at DELIVERED_SIGNAL. Use observed quotes for simulated fills and label them accordingly. Private delivery can validate transport. Commercial return still needs separate independent data, an FX-compatible subscriber outcome path and release review.
5. Reconcile attempted, queued, acknowledged, missing and failed IDs across both private destinations, retain every final outcome and discrepancy, and return the sanitized ledger to Mission F. A production destination, unexpected real subscriber, missing permission, or ambiguous deduplication ends the private exercise. This PR performed no connected send or order and grants no production authorization.
