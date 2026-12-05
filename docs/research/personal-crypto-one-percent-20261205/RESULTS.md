# Personal Crypto one-percent price-move screen

**Decision.** Keep the existing paired swing demo candidate. Neither of the two new intraday rules earns a place in the lineup. Both clear the opportunity or participation question and fail on capture after costs. The sizing comparison did not pass its prerequisite. No release, account default or execution policy was changed.

| November ten-pair scenario | Modeled entries | Days with three entries | Base net return | Stressed net return | Stressed drawdown |
| --- | ---: | ---: | ---: | ---: | ---: |
| M15 daily-open reclaim | 66 base / 40 stress | 19 base / 12 stress | −3.48% | −17.44% | 18.21% |
| H1 momentum continuation | 75 / 75 | 25 / 25 | −3.97% | −12.64% | 16.84% |
| Ranked combination | 75 / 56 | 25 / 18 | −1.94% | −17.17% | 18.47% |

At least one watched pair printed a daily high-to-low price range of 1% or more on every complete date in both samples (92/92 on three pairs and 26/26 on ten). The range measure uses whole-day information retrospectively and can only establish observed movement. The H1 rule reached the 1% target on 28 of its 75 November stressed entries. The account model's loss and drawdown depend on realized targets, stops, time exits and costs. In the longer three-pair sample all three stressed scenarios hit the peak loss lock early, then stopped opening trades. July's flat result in those cases is inactivity following that lock.

The order size uses a cost-inclusive 1% risk budget. The reported returns reflect fees, modeled slippage and observed funding, before any subscription fee. The 10x leverage ceiling is margin availability. Both strategies used the same 0.50% initial price stop and 1.00% price target measured from the modeled fill. The model includes approximate lot, tick, gap and liquidation handling. Scope-specific sample composition, intrabar stop-first assumptions, realized fees, funding marks, order books and broker execution limit interpretation.

At three entries every day over a 30-day month, a 30% gain requires about 0.292% compounded net account gain per entry. At 1% cost-inclusive risk, that is roughly 0.292R per entry. A simple full-stop/full-target benchmark with a 0.50% gross stop, 1.00% gross target and 0.30% round-trip costs needs about 53% winners to break even, or about 69% to approach the account objective at 1% risk. This idealized two-outcome calculation excludes timeouts, funding, gaps and changes in size or risk. It is a bar for testing, not a claim the objective is attainable.

The next useful strategy input is the operator's discretionary trade record. Record the symbol, UTC decision and entry times, direction, initial stop, partial and final exits, commissions, and a one-line entry reason. Include losing trades and the conditions that made the operator skip a setup. Freeze one repeatable entry rule from a development subset and check it on separate sessions before experimenting with exposure.

Reproduce with `python3 scripts/research/mission1/personal_crypto_one_percent.py` once the two retained inputs are restored as described in the [preceding lineup replay](../personal-crypto-selection-20261205/RESULTS.md). This test used archived trade candles and did not enter either validation embargo. [Protocol](PROTOCOL.md) · [Receipt](receipt.json)
