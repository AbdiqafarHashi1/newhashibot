# Forex round-number reclaim: tested variant rejected

The frozen [failed-breakout rule](PROTOCOL.md) had 37 complete Exness five-minute trading days for each pair, including 15 February and 22 March dates. Mean per-trade net bps and profit factor use a fixed exit after 60 minutes and observed bid/ask opens plus modeled trading costs.

| Pair / month | Trades | Base mean at 0m | Stressed mean at 0 / 5 / 15m | Stressed PF at 0m |
| --- | ---: | ---: | ---: | ---: |
| GBPUSD February | 9 | -3.95 | -6.25 / -5.17 / -6.45 | 0.19 |
| GBPUSD March | 16 | -0.10 | -2.40 / -2.39 / -3.04 | 0.61 |
| USDJPY February | 7 | -1.43 | -3.73 / -4.08 / -3.06 | 0.36 |
| USDJPY March | 10 | -3.18 | -5.48 / -4.35 / -3.57 | 0.24 |

The shifted-level control beat the candidate in both months for GBPUSD at 0/5 minutes. Its GBPUSD March stress mean of +4.12 bps at 0m follows a February loss of -4.77 bps and does not warrant promotion. Do not select the shifted control after seeing the outcomes. The 42 candidate events over 74 complete symbol-days are not directly additive as subscriber signals or live confirmations. No leveraged balance results inferred. Reject this exact rule in both pairs.

From the repository root run `python3 scripts/research/mission1/forex_round_reclaim.py`. This runs a deterministic delayed-confirmation and executable-side quote arithmetic self-check before producing the [receipt](receipt.json), including base/stress win fraction and PF for each delay, input hashes, and dates. A second full run exactly matched the retained receipt.
