# Crypto Prop iteration 6 results

All four standalone challenge replays met the modeled five-day requirement through real E/G setups and locked above their equity target. Funded hit its target in May and November. The May–July Funded account finished +0.60% across the full window after its June and July monthly loss locks. [Frozen protocol](PROTOCOL.md) · [Replay receipt](receipt.json)

| Window | Mode | E / G trades | Win rate | Profit factor | Max static DD | Full-window net |
|---|---|---:|---:|---:|---:|---:|
| May–Jul 2025 | Phase 1 | 1 / 4 | 40.0% | 8.954 | 0.75% | +8.44% |
| May–Jul 2025 | Phase 2 | 1 / 4 | 40.0% | 17.051 | 0.75% | +5.52% |
| May–Jul 2025 | Funded | 3 / 8 | 45.5% | 1.104 | 0.75% | +0.60% |
| Nov 1–26, 2026 | Phase 1 | 5 / 4 | 66.7% | 4.097 | 1.23% | +9.82% |
| Nov 1–26, 2026 | Phase 2 | 5 / 4 | 77.8% | 2.882 | 1.23% | +5.69% |
| Nov 1–26, 2026 | Funded | 4 / 3 | 71.4% | 2.796 | 1.26% | +5.43% |

## Equity milestones and final locks

| Window | Mode | First equity target (UTC) | Active days at target | Harvest days | Final lock (UTC) | Elapsed to final lock |
|---|---|---|---:|---:|---|---:|
| May–Jul 2025 | Phase 1 | 2025-05-09 08:30 | 2 | 3 | 2025-05-15 17:15 | 14d 17h 15m |
| May–Jul 2025 | Phase 2 | 2025-05-08 15:30 | 1 | 4 | 2025-05-15 17:15 | 14d 17h 15m |
| May–Jul 2025 | Funded | 2025-05-08 15:30 | 1 | 0 | 2025-05-08 15:30 | 7d 15h 30m |
| Nov 1–26, 2026 | Phase 1 | 2026-11-08 22:00 | 3 | 2 | 2026-11-09 13:15 | 8d 13h 15m |
| Nov 1–26, 2026 | Phase 2 | 2026-11-05 15:30 | 3 | 2 | 2026-11-09 13:15 | 8d 13h 15m |
| Nov 1–26, 2026 | Funded | 2026-11-05 16:00 | 3 | 0 | 2026-11-05 16:00 | 4d 16h 00m |

All challenge final locks had five distinct eligible UTC entry dates. Eleven Harvest fills across the four independent challenge runs used $36.07–$37.50 of modeled risk and held from 15 minutes to 24 hours 30 minutes. Every credited date had one Harvest fill. A Harvest fill could occur later on the equity-target date when that UTC date had no prior countable entry. The hold rule excludes ambiguous first-bar stop or target fills. These are simulated days under the specified research rule.

May–July Funded locked May at +5.83%. June and July each stopped at approximately −2.50% from their own starting equity. November Funded locked at +5.43%. The +1% floor armed in May and November before the targets. Neither raised floor was breached in these replays. Funded has no Harvest requirement.

The iteration 5 result reproduced exactly as a control after refactoring the shared target hook. No parameters were optimized on these windows. May–July uses three pairs and November ten. The two challenge phases were replayed independently from $25,000 in each window, so they do not establish the elapsed time of a sequential two-phase challenge.

## Continuation

Keep the exact G cross-count, E macro gate and Harvest settings fixed for a separate approved data window with a matched universe. For sequential challenge research, start Phase 2 only after a completed Phase 1 lock and run through both phases on a continuous timeline. Retain the earlier exact D2 and iteration 5 controls for comparison.

```bash
python3 scripts/research/mission1/crypto_prop_iteration6.py
python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop_idea.py'
python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop_iteration5.py'
python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop_iteration6.py'
python3 -m unittest discover -s scripts/research/gold-turbo -p 'test_crypto_personal_screen.py'
```
