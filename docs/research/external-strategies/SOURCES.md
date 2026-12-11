# External source-rule adapters

These executable decision evaluators are connected to the native VIP reference lifecycle in this PR. See OWNER-PUBLICATION.md for the owner-directed publication scope. Native exit rules are not converted to made-up fixed targets.

## Spot source identities

Repository: https://github.com/freqtrade/freqtrade-strategies (GPL-3.0 upstream). The new TypeScript expresses trading formulas independently; no upstream Python source is vendored. Review license implications before distribution of any further derivative integration. The effective settings of the third-party comparison could not be recovered, so the inspected source parameters are not represented as an exact replication of those published performance figures.

| Rule | Upstream path under user_data/strategies | Inspected blob |
|---|---|---|
| UniversalMACD | UniversalMACD.py | 62a1b2002fd1697d67c3cdaca583e668de23b7ae |
| PowerTower | PowerTower.py | c99cdfe3b2a298dc060d7ea84c5208907c701115 |
| ADXMomentum | berlinguyinca/ADXMomentum.py | 2ac48debd8449d6b36220f0d6b4e3df300e79fe0 |
| Supertrend | Supertrend.py | 757b15214c0088b38973b3eb0d6bd56bfcfbf56c |
| MultiMa | MultiMa.py | dd398f7f54ddf921678d63329c8612450d2b4bcf |
| ReinforcedAverageStrategy | berlinguyinca/ReinforcedAverageStrategy.py | 39e8a3d88012765161d0e667f46ca4e870791c1b |

Supertrend formula reference: freqtrade/technical at 28b8e2512a581c16fa42250b61a5e4cd0686b697, technical/indicators/supertrend.py. MultiMa requires at least 2242 H4 observations for full exit-chain warmup. Reinforced requires completed 48-hour buckets. UniversalMACD has an inverted default sell interval; PowerTower has strong price-unit dependence. The original stops span 20–34.5% of spot price, not scalp-sized stops. Preserve original conditions rather than silently repairing them. Indicator numerical parity against upstream remains unverified. M5 candle frequency is not holding duration.

## Forex source identities

MIT source repository https://github.com/vrd07/Quant_Trading revision 53e5c9a0f21274d150b1ffd4c01d4dc610e471c8: src/strategies/stoch_pullback_strategy.py, src/strategies/london_breakout_strategy.py, src/data/indicators.py. License notice included. The original class defaults to M15 on USDJPY; its later live configuration uses M5, a 07:00–12:00 UTC entry window and 36 minimum Asian bars. Both variants use stop or six-hour time exits, without a fixed TP. Gold stochastic source has a 2R target without an explicit time stop in the entry rule. The evaluator uses source defaults, closed-bar timestamp convention and a stricter contiguous-history guard. The original execution engine has additional management overlays; their parity is not established.

## Run

Run npm run test:signal-mode for deterministic functional tests. With a verified historical input file, run:

    node --import tsx scripts/research/external-strategies/frequency.ts path/to/closed-bars.json

The command counts raw rising-edge source opportunities and deduplicated symbol/timestamp observations; it does not calculate released actionable signals or claim a measured daily signal frequency. Actual data was not available to this isolated connector implementation.

## Integration and limitations

Native Spot ROI, indicator and trailing exits, Forex target-free exits, source-specific warmup, reference state, scanner scheduling, canonical VIP publication and operator controls are connected in the candidate branch. The causal M15 support/resistance retest is an adaptation of the public breakout-tester rules, and the archived Gold momentum, VWAP and structural-retest adapters are based on the removed MIT-source legs rather than a verified reproduction of the original confluence system. The SSRN VWAP/EMA and proprietary POC strategies are not implemented as separate exact reproductions. All approved publication scopes are recorded in OWNER-PUBLICATION.md. No production activation has occurred. The combined 28-symbol frequency and upstream numerical parity remain unverified.
