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
done
python "$runner/headroom.py" --window benchmark --audit-minutes
python "$runner/purchase_coverage.py"
python "$runner/selection_diagnostics.py"
python "$runner/us_open.py" --window train --fetch
python "$runner/retest.py" --fetch
python "$runner/native_receipt.py"
```

The 760 benchmark and 360 earlier perpetual archive objects are pinned. Normalized spot and positioning data are committed. Their optional `--fetch` reconstructs the normalized panels from registered sources. The US session generators restore only registered minute or quarter-hour development objects. The earlier positioning panel has 110 missing hourly snapshots; the signal skips missing data. The minute loss audit reads 40 sources from the two disputed days. The adaptive runs reuse the frozen Personal event stream and calculate a 30-day pre-purchase warmup for online learning. [Spot input sources](spot-inputs.json) · [Quarter-hour sources](us-open-train-inputs.json) · [Minute entry sources](retest-train-inputs.json) · [Pinned simulator](https://github.com/AbdiqafarHashi1/newhashibot/tree/27882fb1b8929f4023f6f4feaf0505b2bef53c18)

## Tests and release boundary

```sh
python -m unittest discover -s scripts/research/evaluation_followup -p 'test_*.py' -v
python -m unittest discover -s scripts/research/commercial_a -p 'test_*.py' -v
(cd scripts/research/mission1 && python -m unittest test_crypto_prop_ceiling_sweep test_crypto_prop_2step_campaign test_crypto_prop_multi_firm)
(cd ../hashi-v2/scripts/research/mission1 && python -m unittest test_crypto_prop_v2_final test_crypto_prop_v2_lifecycle)
node --import tsx --test scripts/research/commercial_a/test_shock_preview.test.ts tests/execution/cell47FundedRelease.test.ts tests/execution/cell47Native.test.ts
./node_modules/.bin/tsc --noEmit --allowImportingTsExtensions --target ES2022 --module NodeNext --moduleResolution NodeNext --skipLibCheck scripts/execution/crypto-prop-evaluation-mt5.ts scripts/research/evaluation_followup/native_fixture.ts scripts/execution/crypto-prop-shock-preview.ts scripts/research/commercial_a/test_shock_preview.test.ts
```

The local Evaluation command and optional MT5 exporter contract are available for offline replay. A provider-connected test requires an authorized demo paired with the scoped terminal, ETH/BTC and alt symbol specifications, executable quotes, actual fill and partial-close records, reconciled positions, 00:05 balance anchors where applicable, and genuine provider stage receipts. For CFT the current commercial model also needs superseding permission. Mission F owns any reservation of a previously unused period and the independent decision. [Operator runbook](../../../v2/execution/prop-multi/README.md#local-cft-evaluation-lifecycle) · [Native evidence](native-evaluation.json)
