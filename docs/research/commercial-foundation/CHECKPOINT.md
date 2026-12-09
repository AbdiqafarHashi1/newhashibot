# Mission 0 checkpoint · 9 December 2026

**Decision.** Start the four P0 research branches. The selected release is main at `169c6373fa79ad3ab2a30faf0d34be8777fe3175`. The commercial foundation branch is `codex/commercial-research-foundation`. Pin the exact head from this PR when starting child worktrees. The seven products' measured targets, qualification status and commercial blockers are in the [product matrix](README.md). All proposed changes here are offline research.

## Exact reading order

1. Read the [existing mission checkpoint](../../missions/MISSION-1-STATUS.md), [experiment registry](../EXPERIMENT-REGISTRY.md) and [root instructions](../../../AGENTS.md).
2. Read [README.md](README.md), the product's [mission card](MISSIONS.md), [DATA.md](DATA.md), [DISCOVERY.md](DISCOVERY.md) and [SOURCES.md](SOURCES.md). Prop owners also read [PROVIDERS.md](PROVIDERS.md). Each card links its own unchanged source controls and gives kickoff commands.
3. Use [registry.json](registry.json) to locate rules, settings, metrics, code and precise source revisions. `scripts/research/foundation/catalog.py` expands the legacy register and inventories into one JSON view. It covered 65 strategy IDs, 111 registered historical entries and 119 historical study directories at this revision. The product controls include historical-only and blocked cases.
4. Inspect the [receipt cross-check](verification.json), [dated universe](dated-universe.json), [native FX control](forex-control.json), [frozen screen](smoke-plan.json) and [screen results](screen-evidence.json). New evidence belongs on the relevant mission branch. F reviews immutable hashes before any shared code integration.

## Source revisions inspected

| PR | Head inspected | State and relevance |
|---|---|---|
| [281](https://github.com/AbdiqafarHashi1/newhashibot/pull/281) | `c8a1283150b91de102bfebb9ac44f0ead6351cee` | Merged. Historical Mission 1 qualification, native Gold and portfolio evidence |
| [282](https://github.com/AbdiqafarHashi1/newhashibot/pull/282) | `27a63c3867482585c4249f9721922fc52b24266d` | Open. Forex Prop is suspended. Native split-runner and protection lessons are available separately |
| [283](https://github.com/AbdiqafarHashi1/newhashibot/pull/283) | `4e376480a4e105fcd4371d5c72349487a90b49f4` | Merged. Cell 47 native integration and 54-cell ceiling |
| [284](https://github.com/AbdiqafarHashi1/newhashibot/pull/284) | `aec0b5e28c043e2bbda558425c35da20a44cc472` | Open. Release checks owned by this change. F coordinates any necessary integration |
| [285](https://github.com/AbdiqafarHashi1/newhashibot/pull/285) | `27882fb1b8929f4023f6f4feaf0505b2bef53c18` | Open, draft. V2 lifecycle, final speed and ignition evidence is read directly from this pinned Git object |
| [286](https://github.com/AbdiqafarHashi1/newhashibot/pull/286) | `f5a4b87d457ce6684af415e9490824858f8669a2` | Merged. Select its main merge commit for V1 and protected rolling Funded. No newer successor was present when the foundation was prepared |

## Reproduce

Run the following from the pinned foundation checkout, with Python 3.11+ and Node 24. The committed smoke receipt was produced with Node v24.22.3 and Python 3.12.14. Runtime versions intentionally have different trial identifiers. Use the [mission worktree commands](MISSIONS.md) for isolated workers. The only network inputs below are the two public Git objects and ordinary package installation. Additional market archives have separate, hash-pinned [restore commands](DATA.md).

```bash
git fetch --depth=1 origin 169c6373fa79ad3ab2a30faf0d34be8777fe3175 27882fb1b8929f4023f6f4feaf0505b2bef53c18
S="$(git rev-parse --path-format=absolute --git-common-dir)/hashibot-research"
mkdir -p "$S"
npm ci --cache "$S/npm" --no-audit --no-fund
python scripts/research/foundation/catalog.py > "$S/experiments.json"
python scripts/research/foundation/data.py > "$S/data.jsonl"
python scripts/research/foundation/data.py --cache "$S" --verify-retained
python scripts/research/foundation/verify.py > "$S/verification.json"
cmp "$S/verification.json" docs/research/commercial-foundation/verification.json
python scripts/research/foundation/smoke_receipt.py > "$S/screen-evidence.json"
cmp "$S/screen-evidence.json" docs/research/commercial-foundation/screen-evidence.json
node scripts/research/foundation/forex-native.mjs > "$S/forex-control.json"
cmp "$S/forex-control.json" docs/research/commercial-foundation/forex-control.json
node --import tsx scripts/research/mission1/forex_rollover_diagnostic.ts
git diff --exit-code -- docs/research/mission1-forex-20261203/rollover-diagnostic.json
node scripts/research/mission1/vip_paper_source_replay.ts > "$S/vip-source.json"
cmp "$S/vip-source.json" docs/research/mission1-commercial-e-20261203/vip-paper-source-replay.json
node docs/research/nov-four-source/replay.mjs > "$S/four-source.txt"
cmp "$S/four-source.txt" docs/research/nov-four-source/receipt.txt
```

For ongoing screening, use `campaign.py --store "$S" --limit 1`, then `campaign.py --store "$S"` from `scripts/research/foundation/` via Python or the full paths on the B card. The recorded sequence executed 1, then 3, then 0 new trials. Each stage preserves individual results, skips finished trials and includes duplicate references in the request count. Two concurrent workers also claimed a shared trial exactly once in testing.

## Verification completed

| Evidence level | Observed result |
|---|---|
| Source inspection and hash verification | 25/25 V2 manifest files across two studies matched. Eleven decisive main receipts matched Git. The V1 ceiling hash also matched V2's pin, and both phase-pass timestamps agreed on all 20 paired starts. Completion curves across four arms, continuous cash, interval and stressed cushions were recomputed from account ledgers. The expensive Prop campaign was not rerun |
| Data recovery | 1,078 original source references indexed. All 45 retained row payloads matched source hashes. Thirty month-wide archives overlap the earlier embargo. Twenty-four new, small Binance daily archives matched public checksums. A separately pinned May 2025 BTC funding archive was restored and recognized on cached replay. The dated universe calculation reproduced 25/27 verified eligible contracts in the 35-name starting roster |
| Actual reproduction and defect repair | A clean preparation now restores the original contract-specification member, validates its hash and produces the exact prior three-symbol input, SHA-256 `2236f125444e85d7149c77274be5c68090072840d64157f53f5ea261e00e2e7a`. The old preparation depended on unrelated scratch. The 109-completion source-target VIP result and the separate four-source report reproduced byte-for-byte. The historical FX rollover diagnostic also reproduced |
| New bounded historical simulation | The 113-proposal source tape had 24 wins among 109 completions and +25.80R at 5 bps/side, PF 1.293. At 15 bps/side the 1R exit won 56/111 but lost 12.41R, PF 0.798. A 2R exit produced +4.58R on 111, PF 1.060. The source target at 15 bps made +16.94R, PF 1.179. None reached the example PF 1.5 gate. The strict native-entry control produced 53 raw GBPUSD and two USDJPY candidates. Historical provider delivery and connected fills remain unmeasured |
| Local unit and integration tests | **56 passed.** Nine foundation Python regressions, six prior Python regressions and 41 Node tests. Node coverage includes native-bar validation, Cell 47 protection/reconciliation, Personal Demo policy, conditional watches, subscriber outcomes and the local database CAS/outbox integration. The latter uses an isolated PGlite PostgreSQL fixture |
| Connected and live evidence | No connected broker Demo or Telegram shadow was run. No live verification or real cash is claimed. The protected risk presets, native dispatch and production authorization remain the selected release versions |

```bash
python -m unittest discover -s scripts/research/foundation -p 'test_*.py' -v
(cd scripts/research/mission1 && python -m unittest test_crypto_prop_ceiling_sweep test_personal_crypto_30pct test_qualification_b)
node --import tsx --test scripts/research/foundation/forex-native.test.mjs tests/execution/cell47FundedRelease.test.ts tests/execution/cell47Native.test.ts tests/conditionalSignals/watch.test.ts tests/runtime/vipPaperSubscriber.test.ts tests/operations/personalCryptoAggressiveDemo.test.ts tests/vipEngine/engine.test.ts tests/vipEngine/publication.test.ts
git diff --exit-code 169c6373fa79ad3ab2a30faf0d34be8777fe3175 -- supabase mt5-agent src v2 scripts/execution
```

## External dependencies and next action

CFT, HyroTrader and BrightFunded do not establish permission for this shared commercial execution service in their published terms. CFT Instant is closed to new clients. Bright's two Instant trailing-floor descriptions conflict. Model both variants pending an authoritative product-specific answer. The historical FX gaps still need same-server native evidence or a dated broker schedule. The new native BID adapter permits a separate bounded control when that evidence is obtained. Historical spread, funding, swaps, time alignment, fill ordering and provider-specific contract filters remain decisive for any finalist.

A, B, C and D each begin with their card's bounded control and first development hypothesis. E1/E2 work on their own capital and venue scorecards. F first audits use declarations and reproduction, then accepts pinned finalist evidence. The November 27–December 1 block has a prior-use conflict. The December 3–31 final holdout was kept sealed in Mission 0. Raw archives, installed dependencies and generated caches are reproducible scratch outside Git. No new release or provider permission is implied by this checkpoint.
