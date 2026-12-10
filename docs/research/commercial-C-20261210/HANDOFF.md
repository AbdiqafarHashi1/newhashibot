# Reproduce the evidence and continue the private shadow work

PR #289 on `research/commercial-C` is the continuation branch. The prior checkpoint is `d89ea90aef4eabfb496a73cb27f589bfb486e020`. The new strategies and adaptive selectors are research-only. The product wiring is committed for review and isolated verification. [Research decisions](README.md) · [Adaptive results](ADAPTIVE-RESULTS.md)

## Verify without acquiring prices

From the repository root, use Node 24 with the lockfile, Python 3.12, NumPy and pandas. The original Treasury announcement verification also uses Poppler's `pdftotext`. Both economic verifiers read committed development receipts. The continuation verifier checks the 92 baseline files against the original Git object, recomputes every retained strategy/trial and policy decision from its stored evidence, and validates the new manifest. The earlier manifest names some code files that legitimately changed on this branch. Its historical hashes must be checked at the baseline commit.

```sh
npm ci
C=scripts/research/commercial-c
D=docs/research/commercial-C-20261210
python "$C/verify.py"
python "$C/verify_continuation.py"
sha256sum --quiet -c "$D/SHA256SUMS"
python "$C/test_replay.py" -v
python "$C/test_continuation.py" -v
python "$C/test_adaptive.py" -v
python "$C/test_ranking_bound.py" -v
python "$C/test_payoff.py" -v
node --import tsx --test "$C/shadow-audit.test.mjs"
node --import tsx "$C/shadow-audit.mjs" "$D/shadow-fixture-manifest.json" "$D/shadow-fixture.ndjson"
```

Run the Python test entry points in separate processes. The existing research adapters import other experiment directories with the same test module basename. The fixture reports one acknowledgement without an observer receipt, one independently observed fixture message, and zero actual private-transport evidence.

## Reprice the studies

Use a separate checkout or scratch worktree for regeneration. Daily and monthly market archives stay under `.tmp/commercial-c`. The acquisition routines verify input identifiers and hashes, retain unavailable inputs, and run the foundation usage checks. `adaptive_inputs.py` restores 83 original symbol-months for the selector. The two added channel blocks restore 13 instruments each. For the original complete multi-symbol discovery and transfer panels use the earlier acquisition instructions. New-generation score files contain their original program and input hashes. The immutable research receipts are the reference when a later code version changes an execution identity. [Original restoration instructions](../commercial-C-20261209/HANDOFF.md)

```sh
C=scripts/research/commercial-c
python "$C/quotes.py" --months 2026-02 2026-03 2026-04 2026-05
python "$C/session_study.py" discovery
python "$C/spot_flow.py" discovery
python "$C/flow_study.py" discovery --scope fx
python "$C/flow_study.py" discovery --scope gold
python "$C/spot_flow.py" transfer --symbols PAXGUSDT
python "$C/flow_study.py" transfer --scope gold
python "$C/flow_transfer_ticks.py"
python "$C/flow_replication.py" july
python "$C/flow_replication.py" september
python "$C/commodity_study.py" discovery --source XAUUSD
python "$C/commodity_study.py" discovery --source USOIL
python "$C/commodity_study.py" discovery --source XAUUSD --observed-hours
python "$C/commodity_study.py" discovery --source USOIL --observed-hours
python "$C/treasury_study.py" discovery
python "$C/premium_study.py" discovery
python "$C/position_build.py" june
python "$C/position_build.py" august
python "$C/position_build.py" decision
python "$C/adaptive_inputs.py"
python "$C/adaptive_study.py"
python "$C/adaptive_blocks.py" june
python "$C/adaptive_blocks.py" august
python "$C/adaptive_study.py" --replication
python "$C/adaptive_attribution.py"
python "$C/ranking_bound.py"
python "$C/subscriber_parity.py"
```

The adaptive input archive is distinct from the outcome archive. At confirmation the selector sees the last fully closed dealer bar, original entry terms, original quality, session and matured earlier paper labels. It cannot read the current trade return. The stored eligibility reason, score, date support, latest available label, original and displaced IDs allow inspection of any decision. The first selector protocol is at `0030f63`, its immutable scored implementation at `caf2d49`, the follow-up declaration at `a5d4593` and the follow-up implementation at `64a4647`. The February–March session study was declared at `10d1bf2`, taker flow at `90c644a`, the commodity mechanism at `332587b`, the auction at `b897480`, premium convergence at `a470a38` and the separate position-build test at `7df6858`.

## Reproduce the revised qualification

The owner made win rate a preference. Apply the PF, positive stress, month, streak and delivery criteria in the payoff protocol. The offline verifier rechecks all 289 decisions, all 71 discovery portfolios, the 15 original subsets on the existing 112 weekdays and both additional historical months. The discovery freeze is `204ae1c`. The native high-payoff recheck declaration is `44901be`. Results include settlement drawdown in R and paired block uncertainty. [Results and bounds of the comparison](PAYOFF-RESULTS.md)

```sh
C=scripts/research/commercial-c
python "$C/payoff_audit.py"
python "$C/payoff_inputs.py" october2025
python "$C/payoff_inputs.py" january2026
python "$C/payoff_paths.py" discovery
python "$C/payoff_portfolio.py" freeze
python "$C/payoff_paths.py" october2025
python "$C/payoff_paths.py" january2026
python "$C/payoff_portfolio.py" grade
python "$C/payoff_static.py"
python "$C/payoff_native.py" october2025
python "$C/payoff_native.py" january2026
python "$C/payoff_native.py" grade
python "$C/payoff_opening_range.py"
python "$C/verify_continuation.py"
```

For this draft, keep `[skip netlify]` in the PR title and pushed commit message. The repository's GitHub integration built an automatic PR preview on the earlier head `28d3f9d`. The PR title controls preview builds and the commit marker covers branch builds. [Netlify build controls](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/#skip-a-deploy)

## Private observation checkpoint

The program below reads a sanitized export produced in an authorized, isolated observation run. It makes no network request. Record a manifest containing `kind`, inclusive Nairobi `from_day`, exclusive `to_day`, `as_of_ms`, distinct private room aliases for `vip_forex_gold` and `free`, the owner `feed_id`, frozen `policy_revision`, and the NDJSON file's `ledger_sha256`. Use `offline_fixture` for fixtures or `supplied_private_observer_export` for a genuine capture. Provide the hash from the capture boundary. A file digest verifies byte integrity. Room isolation and the observer's provenance require operational evidence. [Example manifest](shadow-fixture-manifest.json) · [Example ledger](shadow-fixture.ndjson)

- A `coverage` row declares each scheduled weekday complete, partial or missing. An omitted weekday is marked missing and stays in the denominator.
- A `plan` row includes the original ID, side, entry, fixed zone, stop, target, confirmation, entry deadline and maximum holding deadline in milliseconds. Include the frozen policy revision, selection for Free at confirmation, the owner feed ID, ordered paired BID/ASK updates, and contemporaneous quote-to-USD conversion where applicable. Preserve all selected plans, including those without private receipts.
- A `queued` row records durable publication work. An `accepted` row records positive Telegram acceptance with private room, message ID and observed time. An `observed` row comes from the independent receiving observer on the identical room and message ID. Record the observed clocks consistently. Keep the raw authorized private evidence outside Git. An acknowledgement alone produces `NO_RECEIPT` for modeled arrival. Genuine partial paths and unsettled trades stay visible.
- Invoke `node --import tsx scripts/research/commercial-c/shadow-audit.mjs MANIFEST.json CAPTURE.ndjson`. The report includes expected, queued, accepted and observed counts by private audience, median and p95 latency, weekday coverage, modeled actionable frequency, all delay/cost scenarios, and every per-plan result. The private observer does not demonstrate a real subscriber trade.
- The scanner's optional `VIP_FX_CALENDAR_URL` accepts an HTTPS object with an offset-qualified `as_of`, explicit `calendar_available` and an array of verified high-impact entries containing currency, impact, a dated event clock and a source URL. Capture the full currency coverage, feed heartbeat, clock synchronization and contract costs in the isolated environment. The internal endpoint's `FOREX_VIP_PAPER_PREVIEW` switch defaults off. The existing production strategy and entitlement checks remain in force.

The next external evidence needed is authorized GC/Euro FX venue data or an owner-supplied same-server feed export, a dated verified calendar and a separately authorized non-reserved private observation window. The main product still requires a qualifying FX contribution, cross-period positive stressed expectancy, four to five actionable deliveries per active trading day and independent review before release. [Existing private verification protocol](../commercial-C-20261209/HANDOFF.md) · [Suite and build receipts](verification.json)
