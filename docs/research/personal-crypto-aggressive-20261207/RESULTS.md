# Personal Crypto Aggressive | December 7, 2026

The existing 4h pullback is the first Demo configuration. Test the two-strategy lineup once the continuation has its own measured release. The pair cleared this replay's two-window balance and sample-size screen. The pullback alone had lower drawdown and a stronger May–July result, with too few naturally closed trades to clear the sample-size screen on its own.

## Stressed one-position replay

BTC, ETH and SOL perpetuals. A continuous $5,000 account per test window, 2% full-size risk at the initial stop, 10× leverage ceiling, 5 bps fee and 10 bps adverse fill per side, with retained funding. The monthly figures use marked equity. Window returns include terminal closes. Drawdown uses sampled portfolio equity.

| Strategy or lineup | May–Jul 2025 return | Peak drawdown | Entries | Nov 1–26, 2026 return | Peak drawdown | Entries |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 4h pullback | +37.98% | 8.56% | 15 | +7.36% | 5.25% | 3 |
| 4h pullback and continuation | +12.35% | 16.53% | 18 | +18.98% | 5.25% | 5 |
| Hourly volume breakout | −18.47% | 20.30% | 16 | +0.97% | 4.02% | 8 |
| 15m session impulse reversal | −0.82% | 3.33% | 2 | +1.55% | 2.29% | 1 |
| Prop E and G using Personal sizing | −8.11% | 20.21% | 16 | +28.36% | 6.62% | 9 |

| Demo lineup | May 2025 | June 2025 | July 2025 | Nov 1–26, 2026 | Natural closes across windows |
| --- | ---: | ---: | ---: | ---: | ---: |
| 4h pullback | +13.25% | +7.74% | +13.08% | +7.36% | 16 |
| 4h pullback and continuation | +16.63% | −8.97% | +5.82% | +18.98% | 21 |

The pair's profit factors were 1.54 and 10.72. November had four natural exits and one terminal close, so its profit factor is particularly sensitive to individual trades. The 5× ceiling gave identical results to 10× for both selected lineups in this replay. At 1% risk the pair returned +6.39% and +9.19%, with drawdowns of 8.62% and 2.66%. Neither Demo lineup had a 30% month, and neither achieved daily participation. These are reused windows on three pairs. They leave independent validation and net results after subscription charges open.

An exploratory combination of the pair and hourly volume breakout returned +23.53% and +20.18%, with 29 and 10 entries. The hourly rule lost money after costs when tested on its own in the longer window and remains out of the Demo preset. The retained results also cover each E/G sleeve, alternate leverage and risk, and multi-position sensitivities. Momentum and reversal research helped motivate the new session hypotheses. [Intraday continuation and reversal research](https://doi.org/10.1016/j.najef.2022.101733).

## Account wiring and next check

1. Open the intended Binance Personal Testnet or Bybit Personal Demo account under account policies. Load the Aggressive Demo limits and save. The draft applies the existing 2% risk profile, a 10× leverage ceiling, one position, and the BTCUSDT/ETHUSDT/SOLUSDT allowlist. Existing policy changes require recertification before new entries.
2. In that account's strategy selection, choose the Aggressive 4h pullback preset when its current measured release is available. The two-strategy option requires both current measured releases and enabled strategies. The continuation has no measured release seeded by this change. Live policy eligibility also stays gated.
3. Certify the intended account and capture the first connected Demo fill, protective orders and exit reconciliation. Local database and mocked transport tests exercise both strategy IDs on all three symbols for Binance and Bybit. Connected provider fills are still unverified.
4. After the Crypto Demo check, proceed with MT5 Prop Challenge/Funded, then Prop Instant using the named firm's applicable rule set.

## Reproduce

From the repository root after installing its locked dependencies:

```sh
python3 scripts/research/gold-turbo/restore_crypto_validation.py
python3 scripts/research/gold-turbo/prepare_crypto_validation.py
python3 scripts/research/mission1/prepare_qualification_b.py
python3 scripts/research/mission1/personal_crypto_aggressive_candidates.py
```

[Protocol](PROTOCOL.md) · [Per-case replay receipt](receipt.json)
