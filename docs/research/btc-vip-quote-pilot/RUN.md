# Run the frozen diagnostic

From the repository root with dependencies installed, Python 3.11+ and Node/tsx available. Use cached exact files in place of the two downloads where available. The quote archive was reachable from the Dot cloud according to the handoff. This checkout made one GET with redirects and a size ceiling; curl returned HTTP 403, exit 22. No warm-up download or historical outcome was evaluated here.

```sh
mkdir -p /tmp/btc-vip-sep01
cd /tmp/btc-vip-sep01
curl -fLsS --max-filesize 18893471 -o quotes.csv.gz 'https://datasets.tardis.dev/v1/binance-futures/quotes/2025/09/01/BTCUSDT.csv.gz'
curl -fLsS --max-filesize 1048576 -o btc-4h.json 'https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=4h&startTime=1742860800000&endTime=1756756799999&limit=965'
cd -
node_modules/.bin/tsx scripts/research/mission1/btc_vip_arrivals.ts /tmp/btc-vip-sep01/btc-4h.json > /tmp/btc-vip-sep01/source.json
python3 scripts/research/mission1/btc_vip_quote_pilot.py /tmp/btc-vip-sep01/source.json /tmp/btc-vip-sep01/quotes.csv.gz > /tmp/btc-vip-sep01/receipt.json
python3 -m unittest discover -s scripts/research/mission1 -p test_btc_vip_quote_pilot.py
```

The 965 rows supply 960 past bars at each of six closes. No subsequent candle enters any decision. Read the receipt's proposal count before interpreting delay arms. A genuine zero is a valid outcome. Size at top of book is an observation, not an exchange fill. Rejected/stale observations cannot supply an execution price. No cost-adjusted returns or frequency extrapolation.
