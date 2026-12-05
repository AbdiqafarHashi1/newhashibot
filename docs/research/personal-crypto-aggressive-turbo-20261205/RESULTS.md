# Personal Crypto Aggressive and Turbo decisions

The Standard two-swing demo comparison remains the selected lineup. This branch does not release an Aggressive or Turbo strategy into trading. Account admin selection now requires both a matching measured release and the exact enabled watcher configuration before offering a candidate as selectable. This prevents a promoted-but-disabled strategy from showing as ready. Saving and runtime execution still use the existing account policy, entitlement and provider gates.

## Aggressive

The H1 pullback with a closed H4 trend filter added frequency. It did not improve the paired account once position overlap and costs were charged.

| Quote-calibrated tail | May–July three-asset test | November ten-asset test |
| --- | ---: | ---: |
| Binance unchanged swing control | 51 entries, +17.24% | 18 entries, +14.00% |
| Binance swing plus H1 | 74 entries, −4.21% | 37 entries, +11.92% |
| Bybit unchanged swing control | 52 entries, +15.92% | 18 entries, +13.87% |
| Bybit swing plus H1 | 73 entries, −4.09% | 36 entries, +12.12% |

The combined arm hit the peak-loss lock in the longer scope on both venue sensitivities. The H1 component failed the longer and November legacy stress screens. Reject this exact rule at fixed risk. Adding it under an Aggressive label would replace stable portfolio results with more admissions and lower returns. This research changes the ordering to stressed net reward/risk for both controls and variants, and therefore has a distinct baseline from earlier cost attribution. Native OHLC and actual retained settlement rates are used with model costs and simulated sizing. These are development periods, without provider order proof.

## Turbo

The passive order study required an observable, strictly crossing opposite quote and enough displayed size after a 250 ms delay. This is a conservative proxy for entry eligibility. Actual fill priority and exit execution require a later connected receipt. Bybit documents that a post-only order is cancelled if it would execute at submission. [Bybit post-only orders](https://www.bybit.com/en/help-center/article/Post-Only-Order)

| Historical quote replay | Parked limits | Resolved | Net per resolved trade | Missing exit evidence |
| --- | ---: | ---: | ---: | ---: |
| Binance May/June/July samples | 24 | 6 | +3.97 bps | 0 |
| Bybit May/June/July samples | 20 | 4 | −11.51 bps | 0 |
| Binance August/September/October transfer | 77 | 24 | −3.67 bps | 3 |

On the three new Binance quote dates, 50 parked orders never had a full-size strict trade-through. Three plausible fills had an unresolved exit and the replay stopped on those symbol-days. The missing exits are excluded from the average so it must not be interpreted as realized portfolio P&L. Only one transfer date was net positive. The candidate failed independent progression and no passive orders were enabled.

## Reproduce

The [frozen protocol](PROTOCOL.md), [Aggressive receipt](aggressive.json), [Turbo initial receipt](turbo.json) and [Binance transfer receipt](turbo-binance-transfer.json) contain source dates and hashes. Restore the original normalized candle inputs and quote archives as specified in the [cost study](../personal-crypto-cost-calibration-20261205/RESULTS.md). The six additional Binance quote files are the three transfer dates × BTCUSDT/ETHUSDT under the same file naming pattern.

```sh
python3 scripts/research/mission1/personal_crypto_aggressive_replay.py
python3 scripts/research/mission1/personal_crypto_turbo_quotes.py /path/to/quote-archives
python3 scripts/research/mission1/personal_crypto_turbo_quotes.py /path/to/quote-archives --binance-transfer
python3 -m unittest discover -s scripts/research/mission1 -p 'test_personal_crypto*.py'
```

Next compare a distinct Aggressive candidate whose entries complement the swing pair during the historically weak month, using the same fixed-size replay and an independent contiguous interval. For a new Turbo mechanism require observable entry and executable protective exits using quote size through expiry, then separately verify finite passive order lifetime and cancelled/partial fill reconciliation on isolated Binance testnet or Bybit demo. Keep Standard paired qualification separate. No credentials, hosted migration, provider order, holdout or release was used.
