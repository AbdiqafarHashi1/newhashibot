# Staggered swing management and a separate lead–lag scalp

Keep the current 5R pullback exit for the first Personal Crypto Aggressive Demo. Use the original 5R exit for the two-position swing challenger. The staggered stop policies and the scalp did not earn admission in these development windows.

## Stressed account comparison

Two positions across distinct assets, 5 bps fee and 10 bps adverse fills per side. Swing entries retain 2% risk and the scalp uses 0.5%. November spans 26 days. Both windows were previously used for development.

| Portfolio | May–Jul 2025 | Nov 1–26, 2026 | Entries by window | Worst sampled drawdown |
| --- | ---: | ---: | ---: | ---: |
| Two-slot fixed 5R swing | +37.13% | +17.28% | 21 / 5 | 12.73% |
| Quarter off at 1.5R, delayed break-even | +27.57% | +15.53% | 23 / 5 | 13.77% |
| Quarter off at 1.5R, delayed trail | +25.75% | +15.53% | 23 / 5 | 15.01% |
| Lead–lag scalp alone | −5.07% | −3.39% | 15 / 16 | 5.07% |
| Fixed swing plus lead–lag scalp | +31.61% | +14.45% | 31 / 19 | 12.76% |

The delayed break-even arm made 15 partial reductions across both windows. Historical win rate increased from 38.1% to 47.8%, while net return fell and worst drawdown increased. Reducing a quarter realized cash at the expense of exposure to later full winners. The managed arm also changed the account's next admissions. At 20 bps adverse fills, static returned +33.16% and +15.55% compared with +13.19% and +13.97% for the break-even arm.

The scalp added 24 trades to the combined account and contributed −$250.94 and −$139.35 within those portfolios. As a standalone strategy, 7 of 31 trades filled its 0.80% target, 21 stopped out, and three timed out. Adding the modeled commissions back still leaves the standalone sleeve negative at its modeled fills. This rejects the tested BTC-to-altcoin catch-up trigger. The short horizon requires reliable continuation and executable quotes.

## Implications for execution

The pullback's released strategy contract uses a full 5R exit and a fixed protective stop. HashiBot has separate TP1 management workflows. Any new partial-exit variant should confirm the reduce-only fill, resize the protective stop to the actual remaining quantity, and verify the stop amendment before treating the trade as protected. This experiment changes no Demo controls or provider behavior.

The evaluation reproduced both prior static control windows at both costs. Preserve the embargoes. For a materially different scalp experiment, start with fresh quote-level market data and measure executable post-cost markouts before using a shared Aggressive slot.

## Reproduce

Restore the data using the [original Aggressive replay setup](../personal-crypto-aggressive-20261207/RESULTS.md#reproduce), then run from the repository root:

```sh
PYTHONPATH=scripts/research/mission1 python3 -m unittest -v test_personal_crypto_managed_scalp test_personal_crypto_exit_ladder
python3 scripts/research/mission1/personal_crypto_managed_scalp.py
```

[Protocol](PROTOCOL.md) · [Summary receipt](receipt.json) · [Trade ledger](trades.json.gz)
