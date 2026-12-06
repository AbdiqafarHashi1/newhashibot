# Bullish-market decline with falling open interest

**REJECT the exact positioning-unwind rule.** The cloud check recovered and verified all 21 frozen BTC/ETH/SOL Binance USD-M metrics archives, despite blocked requests from the initial worker. Each had 288 unique expected UTC timestamps and separate positive outstanding-quantity and notional-value fields. [Binance describes the related open-interest statistics fields](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Open-Interest-Statistics). This measures percentage changes in outstanding quantity within each asset, not liquidation flows or the side that initiated the trade.

Across May 6–12, 2025, 101 shrinking-quantity candidates met the price rule. 62 survived the per-symbol spacing gate; 16 had both matched prior controls, and nine remained after excluding funding-boundary cases. Nine misses the frozen minimum of ten.

| Arrival | Cost/side | Shrink mean net bps | Neutral control | Accumulation control | Shrink wins |
|---|---:|---:|---:|---:|---:|
| Immediate | 8 bps | +2.66 | -6.24 | +2.29 | 5/9 |
| Immediate | 15 bps | -11.36 | -20.25 | -11.72 | 4/9 |
| 15 minutes | 8 bps | -3.30 | +0.67 | +31.17 | 4/9 |
| 15 minutes | 15 bps | -17.31 | -13.34 | +17.14 | 3/9 |

Falling open interest did not separate the usable rebounds from either control at delayed arrival. The positive delayed accumulation control is not a qualified strategy; it is a control with nine observations on reused price dates, not a frozen standalone selection. Do not invert the test or expand dates based on it. This was a one-hour trade-price markout after modeled costs, not an executable subscriber lifecycle, portfolio result or quote backtest. No wiring, promotion or December data use.

See screen.json for archive hashes, exact matched events and results. Put the verified ZIPs and Binance .CHECKSUM files in one directory. The exact base URL is https://data.binance.vision/data/futures/um/daily/metrics/ with path SYMBOL/SYMBOL-metrics-YYYY-MM-DD.zip and checksum suffix .CHECKSUM. From repository root run:

```sh
D=docs/research/crypto-vip-open-interest
python "$D/screen.py" /path/to/metrics --compatibility-only
python "$D/screen.py" /path/to/metrics | cmp - "$D/screen.json"
python -m unittest discover -s "$D" -p 'test_screen.py' -v
```

The receipt reproduced byte-for-byte and both focused tests passed.
