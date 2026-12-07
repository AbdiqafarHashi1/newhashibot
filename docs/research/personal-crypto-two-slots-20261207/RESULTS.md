# Personal Crypto Aggressive two-position results

Two slots improved participation. The single 4h pullback remains the first Demo choice because no two-slot configuration improved both standard-stress windows against it. The strongest higher-upside challenger is the same pullback with a 2% risk budget per position and a strict 4% aggregate admission cap. Its higher drawdown and June sensitivity make it a research candidate.

| Portfolio | May–Jul 2025 | Nov 1–26, 2026 | Entries by window | Worst sampled drawdown |
| --- | ---: | ---: | ---: | ---: |
| Pullback, one slot at 2% | +37.98% | +7.36% | 15 / 3 | 8.56% |
| Pullback, two slots at 2% + 1% | +30.45% | +12.20% | 21 / 5 | 8.47% |
| Pullback, two slots at 2% + 2% | +37.13% | +17.28% | 21 / 5 | 12.73% |
| Pullback, two slots at 1% + 1% | +19.45% | +8.53% | 20 / 5 | 5.32% |
| Pullback and continuation, one slot | +12.35% | +18.98% | 18 / 5 | 16.53% |
| Pullback and continuation, two slots at 2% + 1% | +18.89% | +11.87% | 37 / 8 | 17.18% |
| Regime-routed lineup, two slots at 2% + 1% | +26.85% | +10.20% | 35 / 10 | 11.95% |
| Standalone low-ADX range reclaim | −8.01% | −2.00% | 18 / 1 | 13.57% |

| Pullback configuration | May 2025 | June 2025 | July 2025 | November partial |
| --- | ---: | ---: | ---: | ---: |
| One position | +13.25% | +7.74% | +13.08% | +7.36% |
| Two at 2% + 1% | +16.97% | −2.89% | +14.84% | +12.20% |
| Two at 2% + 2% | +8.84% | +5.36% | +19.57% | +17.28% |

Both tables use the retained BTC, ETH and SOL perpetual markets, 5 bps per side fees, 10 bps per side adverse fills and observed funding. November is a partial month. The replay blocks same-symbol stacking and measures total initial reserved risk at admission using equity before the proposed entry. The 2% + 1% pullback admitted 12 and 2 entries with another position open. The equal-risk 1% + 1% case held the original 2% gross risk ceiling and had lower drawdown with smaller gains. The 2% + 2% challenger reserved up to 3.98% at standard stress, with 8 and 2 overlapping entries.

Doubling adverse fills to 20 bps per side put the 2% + 2% pullback at +33.16% and +15.55% across the two windows. Its June went from +5.36% to −2.47%. The full-risk two-strategy pair hit its peak loss breaker in the longer ordinary-stress run. Restricting a second position to the opposite direction blocked every November opportunity for the pullback and left its results at the one-slot control. The new quiet-range strategy lost at both costs across both windows, so it adds no approved regime coverage. The ADX-routed option increased entries while trailing the benchmark's longer return at higher drawdown.

No provider admission or Demo defaults were changed. Before offering a concurrent Demo mode, qualify the challenger on fresh periods with the same limits, and verify dedicated-account position and order observations, atomic account-wide reservations and protection on two different instruments. Carry the 2% + 1% case as the lower-exposure comparison. Keep existing strategy-release checks in place. The prior pullback and pair controls reproduced exactly at both cost levels.

## Reproduce

Restore the verified inputs using the [original Aggressive replay setup](../personal-crypto-aggressive-20261207/RESULTS.md#reproduce). From the repository root, run:

```sh
PYTHONPATH=scripts/research/mission1 python3 -m unittest -v test_personal_crypto_two_slots test_personal_crypto_monthly_upside
python3 scripts/research/mission1/personal_crypto_two_slots.py
```

[Protocol](PROTOCOL.md) · [Summary receipt](receipt.json) · [Trade ledger](trades.json.gz)
