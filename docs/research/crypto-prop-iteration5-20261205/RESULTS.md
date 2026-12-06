# Crypto Prop iteration 5 results

Routed E+G reached both equity targets in November and missed both in May–July. The November Phase 1 lock stopped with two active days and three still required. The 0.001 BTC check established provisional contract sizing only. [Frozen protocol](PROTOCOL.md) · [Machine-readable receipt](receipt.json)

| Stressed window | Mode | E / G entries | Win rate | Avg win / loss | PF | Max static DD | Max peak-to-valley DD | Full-window net |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| May–Jul 2025 | Phase 1 | 5 / 5 | 10.0% | +0.61R / −1.02R | 0.106 | 6.00% | 8.36% | −6.00% |
| May–Jul 2025 | Funded | 4 / 9 | 7.7% | +0.61R / −1.02R | 0.103 | 6.14% | 8.50% | −6.14% |
| Nov 1–26, 2026 | Phase 1 | 2 / 2 | 100% | +2.32R / — | Undefined, no losses | 0.39% | 1.78% | +8.89% |
| Nov 1–26, 2026 | Funded | 2 / 2 | 100% | +1.67R / — | Undefined, no losses | 0.39% | 1.25% | +5.85% |

| Window and mode | Equity target | Lock time UTC | Time from phase or month start | Active days at lock | Booked gain |
|---|---|---|---|---:|---:|
| May–Jul Phase 1 | +8.2% | Missed | — | — | — |
| May–Jul Funded | +5.2% | Missed | — | — | — |
| November Phase 1 | +8.2% | 2026-11-05 23:15 | 4d 23h 15m | 2 | +8.89% |
| November Funded | +5.2% | 2026-11-05 15:15 | 4d 15h 15m | 2 | +5.85% |

The Funded floor rose to +1.0% on November 5 at 14:45 UTC, after the equity mark reached +3.80%. The account reached the profit target 30 minutes later. There was no raised-floor exit in the sampled window. The −2.5% starting floor triggered in May and June, booking −2.54% and −2.53% from those months' starting marks. A later static lock stopped July and the simulated account finished −6.14%. Floors are based on observed marks and stressed fills can overshoot them.

For the Phase 1 filler check, the hypothetical November 6–8 noon marks put 0.001 BTC at about $75.94–$76.12 notional, above the retained $50 minimum and on the 0.001 lot step. Retained M15 BTC prices cannot verify a 65-second entry/exit. There is no bound firm rule confirming the trade counts as an active day. No filler orders were simulated and no days were credited.

The replay used BTC, ETH and SOL in May–July and all ten of the same retained November pairs used in iteration 4. November had four trades per account. May–July's poor results show that this routing rule did not generalize across the two windows. No F entries or F test cases are part of iteration 5. Earlier research records remain available.

## Continuation

Preserve the exact thresholds and outcomes. Keep D2 and standalone E/G as previously frozen comparators. If widening validation, use an independent approved research window and matched asset universes to distinguish the regime effect from the universe effect. Consider the raised-floor exit verified only after replaying a window that actually reaches the arm threshold and reverses into it. Any claim that filler trades earn active days requires executable BTC data and written rules for the named program.

```bash
python3 scripts/research/mission1/crypto_prop_iteration5.py
python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop_idea.py'
python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop_iteration5.py'
python3 -m unittest discover -s scripts/research/gold-turbo -p 'test_crypto_personal_screen.py'
```
