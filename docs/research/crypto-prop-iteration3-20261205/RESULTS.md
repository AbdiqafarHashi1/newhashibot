# Crypto Prop iteration 3 results

D2 had the strongest standalone replay. It exceeded 1.40 profit factor in both stressed windows for both modes, and reached the 5.2% Funded lock in July. Every Phase 1 case missed 8.2%. The original D reproduced exactly on the original input hashes. [Frozen protocol](PROTOCOL.md) · [Replay receipt](receipt.json)

| Window | Variant | Mode | Entries | Long wins / closes | Short wins / closes | Profit factor | Max equity DD | Net return | Target |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| May–Jul 2025 | D | Phase 1 | 16 | 5/9 (55.6%) | 1/7 (14.3%) | 0.874 | 4.24% | -0.69% | Missed |
| May–Jul 2025 | D | Funded | 16 | 5/9 (55.6%) | 1/7 (14.3%) | 0.874 | 4.24% | -0.69% | Missed |
| May–Jul 2025 | D1 | Phase 1 | 17 | 6/9 (66.7%) | 2/8 (25.0%) | 1.735 | 4.31% | +3.66% | Missed |
| May–Jul 2025 | D1 | Funded | 17 | 6/9 (66.7%) | 2/8 (25.0%) | 1.548 | 4.31% | +2.73% | July +5.22% |
| May–Jul 2025 | D2 | Phase 1 | 9 | 4/7 (57.1%) | 1/2 (50.0%) | 3.202 | 2.80% | +5.52% | Missed |
| May–Jul 2025 | D2 | Funded | 9 | 4/7 (57.1%) | 1/2 (50.0%) | 2.668 | 2.80% | +4.18% | July +5.31% |
| May–Jul 2025 | D3 | Phase 1 | 9 | 4/7 (57.1%) | 1/2 (50.0%) | 3.202 | 2.80% | +5.52% | Missed |
| May–Jul 2025 | D3 | Funded | 9 | 4/7 (57.1%) | 1/2 (50.0%) | 2.668 | 2.80% | +4.18% | July +5.31% |
| Nov 1–26, 2026 | D | Phase 1 | 4 | 0/1 (0.0%) | 2/3 (66.7%) | 0.919 | 1.86% | -0.16% | Missed |
| Nov 1–26, 2026 | D | Funded | 4 | 0/1 (0.0%) | 2/3 (66.7%) | 0.919 | 1.86% | -0.16% | Missed |
| Nov 1–26, 2026 | D1 | Phase 1 | 4 | 0/1 (0.0%) | 2/3 (66.7%) | 1.228 | 2.38% | +0.57% | Missed |
| Nov 1–26, 2026 | D1 | Funded | 4 | 0/1 (0.0%) | 2/3 (66.7%) | 1.537 | 1.89% | +1.06% | Missed |
| Nov 1–26, 2026 | D2 | Phase 1 | 3 | — | 2/3 (66.7%) | 3.100 | 1.86% | +2.06% | Missed |
| Nov 1–26, 2026 | D2 | Funded | 3 | — | 2/3 (66.7%) | 3.100 | 1.86% | +2.06% | Missed |
| Nov 1–26, 2026 | D3 | Phase 1 | 7 | — | 2/6 (33.3%) | 0.106 | 3.41% | -2.32% | Missed |
| Nov 1–26, 2026 | D3 | Funded | 7 | — | 2/6 (33.3%) | 0.106 | 3.41% | -2.32% | Missed |

Net return covers the full replay window. A Funded lock is measured against that calendar month’s opening equity, so a July lock can coexist with a window return below 5.2%. Max equity drawdown is peak to trough on replay marks. Directional rates use naturally closed positions. D3’s November replay had seven entries and six natural closes, all shorts. The seventh is included in PF and return at the terminal mark.

- **D1 exit change.** The wider runner turned both periods positive. Funded PF exceeded 1.40 in both samples. Phase 1 PF was 1.228 in November. The July Funded account locked on July 17 at 09:30 UTC.
- **D2 trend filter.** The filter accepted 17 of 31 May–July and 4 of 5 November candidates. Nine and three became entries. The July Funded account locked on July 16 at 20:30 UTC. The three November closes were all short. These counts and the short November EMA warmup limit confidence in the observed PF.
- **D3 universe expansion.** May–July has only BTC, ETH and SOL. The 1% cap had no measurable effect on D2 outcomes in that sample. November used all eight requested pairs. Six of its seven entries were on added pairs (three AVAX, two DOGE and one BNB). PF fell to 0.106 and return to −2.32%.

## Continuation

Keep the exact D2 parameters and BTC/ETH/SOL universe as the next research comparator. Use an independent window approved for research with sufficient daily and 4H EMA warmup. Preserve the cost model and report both targets separately, together with the number of closes in each direction. Keep D3’s expansion result in the record. All work here is research only.

```bash
python3 scripts/research/mission1/crypto_prop_iteration3.py
python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop*.py'
python3 -m unittest discover -s scripts/research/gold-turbo -p 'test_crypto_personal_screen.py'
```
