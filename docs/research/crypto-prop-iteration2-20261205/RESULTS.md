# Crypto Prop iteration 2 results

The stressed replay used the same retained May 1–July 31, 2025 and November 1–26, 2026 inputs and the same $25,000 Prop account model as iteration 1. The A/B control reproduced exactly at the metric and event level. See the [frozen protocol](PROTOCOL.md), [full replay receipt](receipt.json) and [iteration 1 control](../crypto-prop-idea-20261205/RESULTS.md).

| Window | Lineup | Entries | Closed win rate | Profit factor | Max peak DD | Max daily DD | Net return | +5.2% Funded | +8.2% Phase 1 |
|---|---|---:|---:|---:|---:|---:|---:|---|---|
| May–Jul 2025 | A+B control | 30 | 30.0% | 0.574 | 4.53% | 1.13% | -4.38% | No | No |
| May–Jul 2025 | C | 23 | 17.4% | 0.111 | 6.00% | 1.02% | -6.00% | No | No |
| May–Jul 2025 | D | 16 | 37.5% | 0.874 | 4.24% | 1.18% | -0.69% | No | No |
| May–Jul 2025 | C+D | 17 | 11.8% | 0.046 | 6.03% | 1.18% | -6.03% | No | No |
| Nov 1–26, 2026 | A+B control | 6 | 16.7% | 0.014 | 2.71% | 0.64% | -2.19% | No | No |
| Nov 1–26, 2026 | C | 5 | 40.0% | 0.437 | 1.10% | 0.87% | -0.87% | No | No |
| Nov 1–26, 2026 | D | 4 | 50.0% | 0.919 | 1.86% | 0.79% | -0.16% | No | No |
| Nov 1–26, 2026 | C+D | 6 | 16.7% | 0.140 | 2.79% | 0.79% | -2.29% | No | No |

Win rate uses naturally closed positions, net of costs. Profit factor and net return include closing any position still open at the replay cutoff. Max peak drawdown uses observed marks. Max daily drawdown uses the shared adverse-bar model. Funded thresholds use calendar-month start equity. Phase 1 requires the absolute threshold and five trading days. The three-month Funded scope has three in-window calendar resets including the initial May reference. The receipt may also contain the August 1 boundary record with no trading. No candidate hit the targets or breached the modeled 5% hard daily or 10% hard static loss thresholds. A loss lock starts flattening at its trigger, so modeled exit costs and gaps can carry realized equity beyond the internal threshold.

## What changed

- C produced 53 setups in May–July and 11 in November. Strict trade-through was observed for 32 and 5. A further 17 and 6 expired without it. Setup counts and modeled entries differ because risk, cooldown and executable-size rules still apply. Entry uses no assumed maker discount. A 15-minute candle can establish a trade-through, with queue position and actual fills unresolved.
- D saw 39 and 5 compressed closing breakouts. The next close rejected 8 and 0. The remaining 31 and 5 candidates yielded 16 and 4 standalone stressed entries. D was closest to break-even in both windows. In the Funded simulation D gained approximately 0.71% in June and 1.13% in July, with the multi-month account still finishing down 0.69%.
- C+D produced 17 and 6 entries. Its May–July replay was stopped by the static lock. Neither strategy nor the combined account qualified in these windows.

## Reproduce

```bash
python3 scripts/research/mission1/crypto_prop_iteration2.py
python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop*.py'
python3 -m unittest discover -s scripts/research/gold-turbo -p 'test_crypto_personal_screen.py'
```
