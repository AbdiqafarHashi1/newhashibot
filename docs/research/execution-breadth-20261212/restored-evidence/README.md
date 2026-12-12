# Recovered native twenty-asset Personal evidence

These are restored existing results, not new experiments or new market downloads. They were absent from the earlier final-selection summary and are needed to distinguish the actual H4 source entry from its older hourly approximation.

Source: [successful native verification run 48778464654](https://github.com/AbdiqafarHashi1/newhashibot/actions/runs/48778464654), commit `f7c3d6c7de75883fe03d80844ba2f54c463a4788`. The run evaluates the actual H4 entry with its 960-bar history cap, followed by a declared 15-minute stop-first trade-price execution approximation. Actual exchange fills and account assignments are not established by these receipts.

The two original `results.json` payloads are preserved byte-for-byte inside deterministic gzip files. `manifest.json` records the GitHub artifact IDs, verified archive SHA256 values, original JSON hashes and saved gzip hashes. `native20-all-scenarios.csv` is a direct 132-row projection; it does not choose a new winner after seeing the later year. The original JSON retains monthly returns and all recorded input archive hashes.

| Retained reference: 1% risk, two slots, 5R, 20% peak guard | Ordinary | Adverse |
|---|---:|---:|
| Full 2025 net return | 81.30% | 60.80% |
| Full 2025 geometric monthly return | 5.09% | 4.04% |
| Full 2025 sampled maximum drawdown | 14.65% | 14.63% |
| January–October 2026 net return | 11.08% | 4.81% |
| January–October 2026 geometric monthly return | 1.06% | 0.47% |
| January–October 2026 sampled maximum drawdown | 13.91% | 16.09% |

The prior hourly approximation's 73.05% / 17.19% ordinary period returns are a different experiment. Do not display those numbers as exact native H4 performance. This restored reference also uses different cost and risk assumptions from the new breadth study, so a direct leaderboard comparison needs those distinctions.

The retained risk grid includes 1.5–3% risk, two/three slots, 3R/5R and 20%/30% guard scenarios. Those are allocation/exit scenarios, not new strategy approaches, and are not counted toward the current 100-approach catalog. The source-fixed 1% reference and the owner's previously accepted 2% Growth configuration can be compared without selecting a later-period winner in hindsight. No restored result establishes the full 30% monthly or 90-day doubling objective.

To inspect an original payload locally: `gzip -dc native20-2025.json.gz` or `gzip -dc native20-2026.json.gz`. No old replay needs to run again just to recover these outcomes.
