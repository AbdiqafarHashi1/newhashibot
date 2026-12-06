# Crypto Prop idea · isolated research

This implements and measures the requested strategy/risk idea inside the existing research tools. It does not add a second bot, edit runtime configuration, change the account or send orders. The supplied phase targets are research assumptions.

| Arm, stressed modeled cost | May–July 2025 | Nov 1–26 2026 |
| --- | ---: | ---: |
| M15 Asian sweep with RSI | 20 entries, −3.91% | 4 entries, −1.19% |
| H4 compression with partial and trail | 10 entries, −1.81% | 3 entries, −2.00% |
| Both, shared account | 30 entries, −4.38% | 6 entries, −2.19% |

The combined base-cost results were also negative (−2.31% and −1.85%). All combined positions closed naturally by both cutoffs. Combined stressed closes had 30.0% and 16.7% win rates, 0.574 and 0.014 profit factors, maximum daily drawdown 1.13% and 0.64% and maximum drawdown measured against initial capital 4.59% and 2.19%. Neither custom Challenge threshold nor the 5.2% Funded monthly lock was reached, so average completion time is unavailable. The later Funded and Phase 2 studies start separate hypothetical accounts, without assuming a pass.

The source contained 33/6 Asia proposals and 11/3 squeeze proposals in the two periods before account filters. Signals, thresholds and trailing geometry are fixed. The model uses adverse-first M15 envelopes, modeled friction, native futures volume and recorded funding. A 65-second minimum-day trade needs a different data stream and actual named program rules and was excluded. Gross or paper venue results cannot verify exchange order protection, a program, payouts or profit qualification.

Keep this scope as research only. Preserve the previously retained Gold Prop and Personal Crypto study decisions. [Frozen protocol](PROTOCOL.md) · [Replay receipt](receipt.json)

Reproduce once the two retained input files are normalized as described in the [Personal Crypto source study](../personal-crypto-selection-20261205/RESULTS.md).

```sh
python3 scripts/research/mission1/crypto_prop_idea.py
python3 -m unittest discover -s scripts/research/mission1 -p 'test_crypto_prop_idea.py'
```
