# Crypto VIP 15:00 UTC long — reject tested rule

[Protocol](PROTOCOL.md) fixed before computation. Same BTC/ETH pair on 118 matched dates; equal notional, one modeled basket/day. These are unlevered trade-price proxies, not account returns, canonical admissions, or fills.

| Entry delay | Cost per side | Mean net per basket | Net wins | PF |
| --- | ---: | ---: | ---: | ---: |
| 0m | 8 bps | −25.44 bps | 35/118 | 0.355 |
| 15m | 8 bps | −22.50 bps | 38/118 | 0.332 |
| 0m | 15 bps | −39.44 bps | 31/118 | 0.204 |
| 15m | 15 bps | −36.49 bps | 28/118 | 0.164 |

Stressed 15m monthly net means: May −24.15, June −38.54, July −28.04, Nov 1–26 −58.91 bps. Neither component made money. The matched 14:00 control was also negative (−34.93 bps at stressed 15m). Despite high theoretical participation, the rule did not beat even the losing adjacent hour and falls well below the 65% and 1.5 PF targets. Do not wire this variant or tune neighboring hours on these dates. Keep the existing ten-pair scanner and release gates unchanged. No independent holdout, 5m fill model, new market download, or customer activity.

Run `python docs/research/crypto-vip-utc-peak/screen.py | cmp - docs/research/crypto-vip-utc-peak/receipt.json` from repo root. Output pins the uncompressed input hashes and includes each symbol and matched control at all delays and fees.
