# Personal Crypto Aggressive qualification decision

**Select the existing 2% one-position 4h pullback with its fixed 5R target for the first connected Demo.** The 2% + 2% two-position pullback remains the higher-upside concurrency comparison. A 3% one-slot sizing sensitivity returned the most over the 92-day window and has no release evidence at that risk level. No case met the 30% compounded-monthly or 90-day doubling objective. A doubling over three equal months requires approximately 26.0% compounded monthly. Compounding at 30% would increase equity by 119.7% over three months.

| Pullback sizing | First 90 days, marked | May–Jul total | Compounded monthly across May–Jul | Nov 1–26 | Worst drawdown across windows |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2%, one slot | +39.84% | +37.98% | +11.33% | +7.36% | 8.56% |
| 2% + 2%, two slots | +39.21% | +37.13% | +11.10% | +17.28% | 12.73% |
| 3%, one slot | +63.06% | +59.84% | +16.92% | +10.92% | 12.62% |
| 3% + 1.5%, two slots | +53.74% | +48.75% | +14.15% | +18.43% | 16.84% |
| 4%, one slot | −3.54% | −3.54% | −1.19% | +11.71% | 20.53% |
| 5%, one slot | +1.28% | +1.28% | +0.42% | +16.44% | 21.32% |

The 92-day May–July span has three complete calendar months. The first 90 days use marked equity at the exact boundary and the full window includes simulated closing costs. November is a separate partial month. All table cases use observed funding, 5 bps fees and 10 bps adverse fill per side. At 20 bps adverse fills, the 3% one-slot result was +52.19% marked at day 90 and +49.21% over all 92 days, a 14.27% compounded monthly rate. Both 4% and 5% one-slot variants and the 4% + 2% two-slot sensitivity reached the drawdown breaker in the longer run under both cost models. These tests vary sizing without changing entry or exit edge.

## Executable quote scalp

Six checksum-matched public BTCUSDT quote files, one day per month over three months on each venue. One-second collector-time observations, $1,000 displayed-depth screen, executable ask/bid, one-second additional execution timing, 3 bps additional slippage and modeled taker fees.

| Venue | Completed | Mean net per trade | Positive days | Unresolved exits |
| --- | ---: | ---: | ---: | ---: |
| Binance Futures | 7 | −15.54 bps | 0 / 3 | 0 |
| Bybit | 9 | −17.14 bps | 0 / 3 | 0 |

The 1 bps extra-slippage case also remained negative on both venues. Only one of 16 trades reached the specified gross target. The result is a short feasibility test of this particular order-book pullback trigger, not multi-month account evidence. Risk or leverage increases would only amplify the tested negative expectancy.

## Wiring and release status

The Binance Personal Testnet and Bybit Personal Demo single-position 2% preset already exists. Re-ran 27 local tests covering release filtering, account risk controls, scoped authorization and mocked execution/protection paths. A real connected Demo fill and exit remain unverified. The 2% Aggressive assignment is sandbox-scoped in both application and SQL policy. No sizing sensitivity, concurrent positions or new scalp was enabled. Paid live eligibility still requires independent performance evidence and verified provider order, protection and reconciliation behavior.

Preserve the candidate and unopened holdout. For the next execution workstream, follow the owner's sequence into MT5 Forex Prop Challenge/Funded, then Prop Instant, with the connected Crypto Demo kept available for its own check.

## Reproduce

Restore the input candles using the [original Aggressive replay setup](../personal-crypto-aggressive-20261207/RESULTS.md#reproduce). Use the six pinned public quote archives indexed in the [quote calibration manifest](../personal-crypto-cost-calibration-20261205/quotes.json), at `.tmp/m1-dec7-quotes/<venue>-<YYYY-MM-DD>-BTCUSDT.csv.gz`. Each archive is validated against its manifest SHA-256 before use.

```sh
PYTHONPATH=scripts/research/mission1 python3 -m unittest -v test_personal_crypto_30pct test_personal_crypto_managed_scalp
python3 scripts/research/mission1/personal_crypto_30pct.py
python3 scripts/research/mission1/personal_crypto_quote_scalp.py
node --import tsx --test tests/operations/{personalCryptoAggressiveDemo,personalSwingDemo,accountControls,executionStrategyPresets,canonicalDemoActivation}.test.ts
```

[Protocol](PROTOCOL.md) · [Sizing receipt](receipt.json) · [Quote scalp execution receipt](quote-scalp.json)
