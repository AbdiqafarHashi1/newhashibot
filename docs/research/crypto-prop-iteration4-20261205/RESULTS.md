# Crypto Prop iteration 4 results

The Fast-Pass replay produced Phase 1 equity locks in each window, but different strategies led each period. G and the combined account locked May Funded and subsequently ended the three-month account at a loss. E and the combined account locked November Funded. F missed both targets in both windows. [Frozen protocol](PROTOCOL.md) · [Machine-readable receipt](receipt.json)

| Window | Strategy | Mode | Entries | Win rate | Avg win | Avg loss | PF | Max equity DD | Net return |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| May–Jul 2025 | E | Phase 1 | 7 | 0.0% | — | -1.02R | 0.000 | 5.76% | -5.76% |
| May–Jul 2025 | E | Funded | 7 | 0.0% | — | -1.02R | 0.000 | 5.76% | -5.76% |
| May–Jul 2025 | F | Phase 1 | 24 | 33.3% | +1.29R | -1.31R | 0.549 | 9.03% | -5.34% |
| May–Jul 2025 | F | Funded | 24 | 33.3% | +1.29R | -1.31R | 0.549 | 9.03% | -5.34% |
| May–Jul 2025 | G | Phase 1 | 4 | 50.0% | +5.66R | -0.83R | 5.586 | 3.45% | +8.39% |
| May–Jul 2025 | G | Funded | 35 | 28.6% | +2.33R | -1.14R | 0.722 | 13.99% | -6.13% |
| May–Jul 2025 | E+F+G | Phase 1 | 12 | 41.7% | +3.26R | -1.26R | 2.844 | 3.45% | +9.05% |
| May–Jul 2025 | E+F+G | Funded | 66 | 33.3% | +2.34R | -1.28R | 0.818 | 14.47% | -6.23% |
| Nov 1–26, 2026 | E | Phase 1 | 10 | 70.0% | +1.85R | -1.25R | 3.739 | 2.05% | +8.43% |
| Nov 1–26, 2026 | E | Funded | 8 | 62.5% | +1.93R | -1.25R | 2.852 | 2.05% | +5.70% |
| Nov 1–26, 2026 | F | Phase 1 | 33 | 27.3% | +1.98R | -1.32R | 0.629 | 9.11% | -6.00% |
| Nov 1–26, 2026 | F | Funded | 33 | 27.3% | +1.98R | -1.32R | 0.629 | 9.11% | -6.00% |
| Nov 1–26, 2026 | G | Phase 1 | 15 | 33.3% | +1.01R | -0.98R | 0.302 | 7.33% | -6.02% |
| Nov 1–26, 2026 | G | Funded | 15 | 33.3% | +1.01R | -0.98R | 0.302 | 7.33% | -6.02% |
| Nov 1–26, 2026 | E+F+G | Phase 1 | 46 | 34.8% | +1.90R | -1.23R | 0.739 | 12.27% | -6.10% |
| Nov 1–26, 2026 | E+F+G | Funded | 27 | 48.1% | +1.85R | -1.30R | 1.469 | 5.86% | +5.37% |

Returns, win rate, and payoff include terminal closes. Max equity DD measures drawdown from a prior peak. The separate 6% static circuit breaker measures loss from starting capital. A lock triggers at observed adverse prices and flattening incorporates execution costs, so results can book beyond a trigger. Some replays also temporarily crossed the 2.5% daily threshold. These measurements come from retained bars and simulated fills.

## Exact target locks

| Strategy | Mode | UTC lock | Time from phase/month start | Booked gain | Active days at Phase 1 lock |
|---|---|---|---:|---:|---:|
| G | Phase 1 | 2025-05-08 20:30 | 7d 20h 30m | +8.39% | 3 |
| G | Funded | 2025-05-08 15:45 | 7d 15h 45m | +6.61% | — |
| E+F+G | Phase 1 | 2025-05-08 20:45 | 7d 20h 45m | +9.05% | 6 |
| E+F+G | Funded | 2025-05-08 15:45 | 7d 15h 45m | +6.25% | — |
| E | Phase 1 | 2026-11-08 00:00 | 7d 00h 00m | +8.43% | 4 |
| E | Funded | 2026-11-06 00:45 | 5d 00h 45m | +5.70% | — |
| E+F+G | Funded | 2026-11-09 14:00 | 8d 14h 00m | +5.37% | — |

All unlisted target cases missed. G in May and E in November reached the Phase 1 equity target in three and four active days, respectively. Only the May combined account both reached +8.2% and logged at least five active days in this replay. The model recorded the equity lock immediately as requested.

May–July covered BTC, ETH and SOL. November covered all ten retained pairs (BTC, ETH, SOL, BNB, XRP, ADA, DOGE, LINK, AVAX and LTC). The two windows therefore differ in both dates and universe. The runs used the same 5 bps/side fee, 10 bps/side adverse execution, and observed funding. The two-slot book retained its 2% aggregate risk budget, so a nominal second allocation can be clipped.

## Continuation

Keep the earlier fixed D2 as a comparator. Treat E and G as separate fixed hypotheses for an independent approved research window. To distinguish strategy behavior from universe effects, run a BTC/ETH/SOL comparison alongside the retained wider universe. Report actual active days at each lock and every calendar Funded return. No further tuning on these replay dates.

```bash
python3 scripts/research/mission1/crypto_prop_iteration4.py
python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop*.py'
python3 -m unittest discover -s scripts/research/gold-turbo -p 'test_crypto_personal_screen.py'
```
