# Market-supported Crypto laggard rebound: retire tested rule

The frozen rule produced eight setups across 90 eligible days, or 0.089 proposals per day. All eight entered in both price-proxy delay arms. Net mean is in basis points per closed trade. PF is gross positive net returns divided by absolute negative net returns.

| Entry month | Trades per arm | 0m mean base / stress | 15m mean base / stress |
| --- | ---: | ---: | ---: |
| May 2025 | 3 | +68.00 / +53.94 | +53.23 / +39.18 |
| June 2025 | 2 | +44.55 / +30.50 | +40.50 / +26.46 |
| July 2025 | 3 | −84.82 / −98.77 | −65.60 / −79.57 |
| Pooled | 8 | +4.83 / −9.19 | +5.49 / −8.53 |

Stressed PF was 0.904 at entry and 0.905 after 15 minutes. Stressed positive closes were 3/8 and 4/8 respectively. The candidate failed the minimum sample, July expectancy, pooled win-rate and PF gates at both delays. Retire the frozen variant. The two low-count positive months do not justify changing thresholds or adding this rule to customer routing.

This uses the retained development candles and actual funding, with modeled fee and impact costs. Five-minute executable prices, depth and subscriber admission are unmeasured. The receipts describe per-proposal outcomes, without position sizing or customer cash. Reproduce with `python3 docs/research/crypto-relative-rebound/replay.py` and compare stdout to [receipt.csv](receipt.csv).
