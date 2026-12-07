# Personal Crypto Aggressive monthly upside

Keep the fixed 5R pullback as the first Demo strategy. Two exit changes and one distinct entry were compared at the same 2% initial risk, with one open position across BTC, ETH and SOL. No variant cleared the monthly improvement screen. The current pullback produced the strongest median full month, and all three full months were positive.

## Monthly marked equity

5 bps taker fees and 10 bps adverse fills per side, with recorded funding. Returns use a continuous account within each window. November spans 26 days and is excluded from the full-month median. Worst drawdown uses sampled equity.

| Research arm | May 2025 | June 2025 | July 2025 | Median full month | Nov 1–26, 2026 | Worst drawdown |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 5R pullback | +13.25% | +7.74% | +13.08% | **+13.08%** | +7.36% | 8.56% |
| Pullback and existing continuation | +16.63% | −8.97% | +5.82% | +5.82% | +18.98% | 16.53% |
| Sell half at 5R, trail the rest | +7.34% | −1.88% | +16.68% | +7.34% | +8.65% | 11.47% |
| Same runner, gated by trend efficiency | +7.34% | −1.88% | +16.68% | +7.34% | +7.36% | 11.47% |
| Weekly relative-strength EMA reclaim | −3.15% | −8.24% | −2.20% | −3.15% | +10.18% | 20.17% |
| Pullback with relative-strength fallback | +0.61% | +4.46% | +9.31% | +4.46% | +12.42% | 13.75% |

At 20 bps adverse fills per side, the fixed pullback earned +31.65% in the May–July window and +6.64% in November. The runner earned +17.88% and +7.87%. The relative-strength fallback earned +10.43% and +11.00%, and turned May slightly negative. The best full month across all arms at standard stress was +16.68%.

## Where the extra upside came from

- The fixed pullback and ungated runner each took 15 entries in the May–July window. Nine were shared, and six baseline entries were displaced because the account could hold only one position. Two shared July winners improved in realized R, while a June SOL winner was missed and the shared June ETH winner gave back some profit. The July improvement therefore came with material opportunity cost.
- The November runner improvement came from one shared SOL winner. That trade made $507 net against $433 in total window profit. Three entries and two naturally closed trades are too few to treat the lift as dependable.
- The trend-efficiency gate left the historical runner results identical and reverted to the fixed target for the November winner. The relative-strength entry lost money in all three full months. The fallback traded more often, yet had lower returns over May–July and a weaker median month than the pullback alone.

The windows have already been used for development. They support retaining the fixed target for Demo and rejecting these alternatives at the tested settings. They leave commercial returns, strategy capacity and performance on untouched months unresolved. Use the reserved qualification window after it completes. Keep connected Demo certification separate from the historical research.

## Reproduce

Restore the verified inputs using the [preceding Aggressive replay commands](../personal-crypto-aggressive-20261207/RESULTS.md#reproduce). Run the following from the repository root.

```sh
PYTHONPATH=scripts/research/mission1 python3 -m unittest -v test_personal_crypto_monthly_upside
python3 scripts/research/mission1/personal_crypto_monthly_upside.py
```

[Protocol](PROTOCOL.md) · [Summary receipt](receipt.json) · [Trade ledger](trades.json.gz)
