# Cell 47 V2 commercial qualification

**Decision: retain Cell 47 V1 for Evaluation and Funded.** No V2 candidate qualifies for commercial promotion or connected demo qualification. The initial V2 combination lost three full passes and failed the continuous Funded account. The revised rolling harvest is the strongest historical Funded challenger. It passed the pinned replay-only gates, then lost cash and payment frequency under the matched CFT waiting-period model and failed survival in both combined execution stresses. The fastest refined Evaluation challenger added two sub-30-day passes, lost one full pass, increased funded guard stops, and introduced a daily breach on the frozen older period.

- [Results and root causes](RESULTS.md)
- [Lifecycle comparison and validation tables](SCORECARD.md)
- [Challenge cohorts](challenge-cohorts.csv), [standalone months](monthly-standalone.csv), and [continuous months](monthly-continuous.csv)
- [Machine-readable position, slot, lifecycle and economics scorecard](scorecard.json.gz)
- [Experiment journal and decisions](JOURNAL.md)
- [Verification, providers and qualification checklist](VERIFICATION.md)
- [Initial ablations](INITIAL_RESULTS.md), [initial protocol](INITIAL_PROTOCOL.md), and [artifact checksums](SHA256SUMS)

The pinned baseline is [PR #283](https://github.com/AbdiqafarHashi1/newhashibot/pull/283) at `c8a3105521cce8b0a192466414a8b110d393adec`. The first V2 benchmark is [Actions run 48213936156](https://github.com/AbdiqafarHashi1/newhashibot/actions/runs/48213936156) at `bd7a14e80a0586a68b5dda7d60acaccdc9b51474`. The preserved receipt is extracted from artifact `16242606381`. The original ZIP SHA-256 was `c4a9b12f9c9baa473964e5a177015426c1e37f2d9feea93afaf0ba4de71a7b38`.

## Reproduce

The existing downloader reuses verified files in `.tmp/crypto-prop-2step`. Restoring the cache obtains 780 monthly files plus ten daily repairs. The pinned runner compares the complete 790-entry data manifest and signal counts before accepting results. Run these commands from the V2 branch checkout. Use a scratch output directory to preserve the retained original evidence.

```sh
export PYTHONPATH=scripts/research/mission1
research=docs/research/crypto-prop-v2-20261209
replay=.tmp/cell47-qualification
mkdir -p "$replay"
python3 -c 'from crypto_prop_2step_data import main; from crypto_prop_ten_coin import SYMBOL_UNIVERSE; main(SYMBOL_UNIVERSE)'
python3 scripts/research/mission1/crypto_prop_v2.py --diagnostics-only --output-dir "$replay/v1"
cp "$research/initial-receipt.json.gz" "$replay/"
python3 scripts/research/mission1/crypto_prop_v2_refined.py \
  --policy E-engine-risk --policy E-slot-risk --policy E-engine-order --policy E-phase2-c6-target \
  --policy E-daily-pause --policy F-roll-checked --policy F-roll-established --policy F-early-harvest \
  --policy F-reserve-cap --policy F-protected-28 --policy F-protected-peak --policy F-partial-c1-c6 \
  --policy F-engine-risk --output "$replay/refinement-receipt.json.gz"
python3 scripts/research/mission1/crypto_prop_v2_refined.py \
  --policy E-phase1-c2-priority --policy E-phase2-c2-partial --policy E-phase1-stalled-c1 \
  --policy F-roll-reserve --policy F-roll-eligibility --policy V1-eligibility \
  --output "$replay/iteration2-receipt.json.gz"
python3 scripts/research/mission1/crypto_prop_v2_refined.py --details \
  --frozen "$research/FROZEN_VALIDATION.json" --output "$replay/shortlist-receipt.json.gz"
python3 scripts/research/mission1/crypto_prop_v2_refined.py --fresh --download-fresh \
  --frozen "$research/FROZEN_VALIDATION.json" --output "$replay/fresh-receipt.json.gz"
python3 scripts/research/mission1/crypto_prop_v2_refined.py --stress \
  --frozen "$research/FROZEN_VALIDATION.json" --output "$replay/stress-receipt.json.gz"
python3 scripts/research/mission1/crypto_prop_v2_refined.py --stress \
  --frozen "$research/FROZEN_VALIDATION.json" --scenarios "$research/STRESS_ABLATIONS.json" \
  --output "$replay/stress-ablations-receipt.json.gz"
python3 scripts/research/mission1/crypto_prop_v2_intrabar.py \
  "$replay/refinement-receipt.json.gz" "$replay/intrabar.json"
python3 scripts/research/mission1/crypto_prop_v2_scorecard.py "$replay"
(cd "$research" && sha256sum -c SHA256SUMS)
```

Every new replay receipt embeds the input ZIP hashes, base configuration and variant parameters. The frozen comparison and its candidate controls were committed before retrieving the older validation window. The stress code and scenario documents are research-only. A production promotion remains disabled in the replay qualification output.
