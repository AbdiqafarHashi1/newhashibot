# Evaluation continuation and reproduction

PR 288 continues on `research/commercial-A`. The historical control still uses Cell 47 V1. The owner has kept sealed confirmation and production activation separate from development. The 2024 and 2026 transfers here were already used by this research program. No strategy has qualified. [Account results](README.md) · [Earlier PR handoff](../commercial-A-20261209/CHECKPOINT.md) · [Provider rules](../commercial-foundation/PROVIDERS.md)

## Reproduce the numerical evidence

Run from the repository root. The standalone verifiers use committed artifacts. For dynamic replay use Python 3.12, NumPy 2.3.5, pandas 2.2.3, scikit-learn 1.8.0, Node 24.22.3 and the repo npm lockfile. The simulator must be a clean sibling checkout at the commit shown. Use a scratch checkout to regenerate packed receipts. Gzip container bytes can depend on the Python/zlib build.

```sh
runner=scripts/research/evaluation_followup
python scripts/research/commercial_a/verify_evidence.py
python "$runner/verify_followup.py"
git fetch origin pull/285/head
git worktree add --detach ../hashi-v2 27882fb1b8929f4023f6f4feaf0505b2bef53c18
npm ci --no-audit --no-fund
python scripts/research/commercial_a/inputs.py --fetch
python scripts/research/commercial_a/transfer_data.py
python "$runner/spot_data.py"
for window in train benchmark prior
do
  python "$runner/spot.py" --window "$window"
done
for window in train internal prior
do
  python "$runner/position_data.py" --window "$window"
  python "$runner/position_screen.py" --window "$window"
done
python "$runner/walk_forward.py" --window train
python "$runner/pairs.py" --window train
for window in train internal prior
do
  python "$runner/single_leg.py" --window "$window"
done
for window in benchmark prior
do
  python "$runner/swing.py" --window "$window"
  python "$runner/headroom.py" --window "$window"
  python "$runner/adaptive.py" --window "$window"
  python "$runner/native_select.py" --window "$window"
  python "$runner/deadline_select.py" --window "$window"
done
python "$runner/headroom.py" --window benchmark --audit-minutes
python "$runner/purchase_coverage.py"
python "$runner/selection_diagnostics.py"
python "$runner/us_open.py" --window train --fetch
python "$runner/retest.py" --fetch
python "$runner/onchain.py" --window train
python "$runner/dex_flow.py"
python "$runner/native_receipt.py"
```

The 760 benchmark and 360 earlier perpetual archive objects are pinned. Normalized spot and positioning data are committed. Their optional `--fetch` reconstructs the normalized panels from registered sources. The US session generators restore only registered minute or quarter-hour development objects. The earlier positioning panel has 110 missing hourly snapshots; the signal skips missing data. The minute loss audit reads 40 sources from the two disputed days. The adaptive runs reuse the frozen Personal event stream and calculate a 30-day pre-purchase warmup for online learning. [Spot input sources](spot-inputs.json) · [Quarter-hour sources](us-open-train-inputs.json) · [Minute entry sources](retest-train-inputs.json) · [Pinned simulator](https://github.com/AbdiqafarHashi1/newhashibot/tree/27882fb1b8929f4023f6f4feaf0505b2bef53c18)

The Ethereum event archive in Git suffices for the on-chain screen. Optional `python "$runner/onchain.py" --window train --fetch` indexes the 2,832,119 declared mainnet blocks, checks boundary timestamps and samples canonical node receipts. Six indexed entries had evidence of reorganization. The collector retains their exclusions and 12 verified event identities. The DEX coverage replay inspects two historically bound pools, using 171 bounded log ranges. Public indexer or node outages interrupt acquisition. Reuse the per-query cache on retry. [Registered events](onchain-train-events.json.gz) · [Matched swaps and coverage](dex-flow-coverage.json)

## Tests and release boundary

The verification covers 210 account curves, 50 standalone signal specifications, three generations of adaptive selection and the original 504 checks across 292 prior evidence objects. The focused suites exercise 93 cases. The phase-target controller also replays two unchanged static purchase paths per period and cost to verify that restoring each frozen candidate preserves every entry, execution, phase close and terminal balance.

```sh
python -m unittest discover -s scripts/research/evaluation_followup -p 'test_*.py' -v
python -m unittest discover -s scripts/research/commercial_a -p 'test_*.py' -v
(cd scripts/research/mission1 && python -m unittest test_crypto_prop_ceiling_sweep test_crypto_prop_2step_campaign test_crypto_prop_multi_firm)
(cd ../hashi-v2/scripts/research/mission1 && python -m unittest test_crypto_prop_v2_final test_crypto_prop_v2_lifecycle)
node --import tsx --test scripts/research/commercial_a/test_shock_preview.test.ts tests/execution/cell47FundedRelease.test.ts tests/execution/cell47Native.test.ts
./node_modules/.bin/tsc --noEmit --allowImportingTsExtensions --target ES2022 --module NodeNext --moduleResolution NodeNext --skipLibCheck scripts/execution/crypto-prop-evaluation-mt5.ts scripts/research/evaluation_followup/native_fixture.ts scripts/execution/crypto-prop-shock-preview.ts scripts/research/commercial_a/test_shock_preview.test.ts
```

The local Evaluation command and optional MT5 exporter contract are available for offline replay. A provider-connected test requires an authorized demo paired with the scoped terminal, ETH/BTC and alt symbol specifications, executable quotes, actual fill and partial-close records, reconciled positions, 00:05 balance anchors where applicable, and genuine provider stage receipts. For CFT the current commercial model also needs superseding permission. Mission F owns any reservation of a previously unused period and the independent decision. [Operator runbook](../../../v2/execution/prop-multi/README.md#local-cft-evaluation-lifecycle) · [Native evidence](native-evaluation.json)

## Exact continuation checkpoint

Keep the selected V1 configuration and the three prospective selector generations frozen. Start independent reproduction with `verify_followup.py`. It recomputes first passages from the account traces, each asset/engine score and the account-specific target/deadline ranks using only native outcomes available by that decision. Stage receipts and market observations for the current replay are fixtures and public exchange data. No provider-side order or actual phase approval is represented.

For venue reconciliation, the first required input is the provider's executable bid/ask, available size, open inventory, lot grid and day-opening ledger on the two exact loss paths. Start with SOLUSD and ETHUSD on March 2, 2025, 15:00–16:00 UTC, then BTCUSD and ETHUSD on March 23, 2026, 16:00–17:00 UTC. Include prior day-anchor, fills, fees and funding for the affected accounts. Replay the frozen guard and compare exact firm adjudication and booked liquidation cash. Record the scope of any commercial permission before proposing a connected demonstration. [Purchase IDs and minute traces](minute-loss-audit.json) · [Provider contract disposition](README.md#costs-drawdown-and-provider-terms)

The finalized Ethereum discovery and the same-transaction disposal follow-up are closed. Among 3,689 WETH liquidation transactions in the 2025 preselected hours, 599 contained a WETH sale in either registered USDC pool. Even attributing the sales to forced liquidation up to the amount seized left nine eligible hours, below the 30-trade minimum. Only eight of 56 purchase windows included any such hour in their first 30 days. The development freeze is empty. [Frozen sale definition](DEX_FLOW.md) · [Coverage and timestamps](dex-flow-coverage.json) · [Discovery freeze](onchain-freeze.json)

The next execution-sensitive selection comparison can proceed when an authorized provider supplies timestamped side-specific quotes, displayed or executable size, and partial, missed and stop-fill outcomes. At the 823 benchmark and 350 earlier collision clocks, start with the same five strategy candidates and their committed signal timestamps. Estimate realizable net R using only previously observed fills and the quotes already available at each decision. Reserve the native lot and stop risk before ranking. Compare against the frozen static, friction-only and realized-exit ranks on identical account paths and deadlines. Publish both actual coverage and the result for missing quote windows. A provider with a different symbol list, leverage, day clock or permission requires its own contract-parity cohort. Coordinate an unused interval with Mission F before independent qualification.
