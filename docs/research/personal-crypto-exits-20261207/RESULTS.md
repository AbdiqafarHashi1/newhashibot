# Personal Crypto Aggressive exit ladder

Retain the original signal-space 5R target and static structural stop for the first Demo. Keep the two-position version of the same exit as the higher-upside research candidate. The 12.73% sampled drawdown is within the modeled 20% peak breaker, and it remains an observed figure from short reused samples. Two slots improved July and the November window, and the May–July aggregate was slightly lower than with one position.

## What the 26 baseline trades did

These are the two-position, 2% plus 2% trades from both retained windows using 5 bps fees and 10 bps adverse fills per side. Touches use the actual modeled entry and initial stop distance. Counts are cumulative. Net losses include simulated fees and funding.

| Reached while open | Trades | Exited below that price-R level | Finished net negative | Exited at initial stop |
| --- | ---: | ---: | ---: | ---: |
| 1R | 19 | 10 | 7 | 6 |
| 2R | 12 | 3 | 2 | 1 |
| 3R | 9 | 0 | 0 | 0 |
| 4R | 9 | 0 | 0 | 0 |
| Exact 5R measured from stressed fill | 0 | 0 | 0 | 0 |

**Nine trades filled the original 5R target.** The order level is established from the signal reference and stop. Entry slippage and tick rounding shorten its R multiple when measured from the actual modeled fill. The replay also stops measuring excursions as soon as the trade is closed. The nine trades that reached 3R all filled the original target, and the trades that gave back a gain turned before 3R. The one-position control counted 13, 8, 7 and 7 touches at 1R through 4R across 18 entries, with seven original target fills.

## Which exit performed best

BTC, ETH and SOL, two different assets at once, 2% per trade and 4% maximum reserved initial risk. Stops in the managed scenarios are evaluated on confirmed 15m closes, except the modeled same-bar partial-exit ambiguity rule.

| Exit | May–Jul 2025 | Nov 1–26, 2026 | May–Jul win rate | Worst sampled drawdown |
| --- | ---: | ---: | ---: | ---: |
| Original 5R and static stop | **+37.13%** | +17.28% | 38.1% | 12.73% |
| Full exit at 1R | −4.50% | +11.00% | 52.2% | 17.82% |
| Full exit at 2R | +1.35% | +6.79% | 37.5% | 12.53% |
| Full exit at 3R | +15.99% | +10.55% | 39.1% | 12.72% |
| Full exit at 4R | +26.17% | +14.31% | 38.1% | 12.74% |
| Break-even after 1R close | +17.81% | **+18.00%** | 31.3% | 15.84% |
| Break-even after 2R close | +25.62% | +17.28% | 37.5% | 15.55% |
| Step locks from 2R | +21.81% | +17.28% | 42.9% | 14.40% |
| Trail 1.5R after a 2R close | +16.30% | +17.28% | 39.3% | 13.57% |
| Half at 2R, rest at original target | +22.40% | +12.09% | 50.0% | 12.71% |

Earlier exits can raise win rate. The 1R target had 52.2% wins in May–July and a net loss. Its shorter holding period made room for more trades, so every row comes from a continuous account replay. At 20 bps adverse fills per side, the static exit returned +33.16% and +15.55%. Break-even after a 2R close returned +24.13% and +15.55%, with 16.85% maximum drawdown in May–July versus 10.83% for the static exit. Break-even after a 1R close also lost its November advantage under that cost model. Neither break-even threshold merits upgrading the Demo preset on this evidence.

## What the Demo plan does

The pullback strategy plan has a static protective stop and a full exit at one shared target level. Its certified strategy contract has no pre-target break-even, trailing or profit-lock rule. Binance and Bybit monitor code has management for other workflows after a verified TP1 on a surviving position. Binance also has a separate profit-lock study mode with gated testnet actions. A shared full-target level provides no earlier checkpoint for the pullback. No exchange-side stop policy was changed in this research. Independent qualification and a connected two-position protection check remain open.

[Strategy management contract](../../../supabase/functions/_shared/strategy-plan.ts) · [Binance monitor](../../../supabase/functions/binance-testnet-monitor/index.ts) · [Bybit monitor](../../../supabase/functions/bybit-testnet-monitor/index.ts)

## Reproduce

Restore the inputs with the [original Aggressive replay setup](../personal-crypto-aggressive-20261207/RESULTS.md#reproduce), then run from the repository root:

```sh
PYTHONPATH=scripts/research/mission1 python3 -m unittest -v test_personal_crypto_exit_ladder test_personal_crypto_two_slots
python3 scripts/research/mission1/personal_crypto_exit_ladder.py
```

[Protocol](PROTOCOL.md) · [Summary receipt](receipt.json) · [Trade ledger](trades.json.gz)
