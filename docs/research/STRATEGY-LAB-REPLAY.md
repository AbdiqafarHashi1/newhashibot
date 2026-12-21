# Strategy lab replay · 21 December 2026

**Keep all 15 methods in research.** The best-looking periods failed to repeat, depended on very few days or had too few observations. These historical comparisons do not establish a deployable strategy or measure GPT approval, VIP delivery or provider fills.

## What changed the decision

The [same detector](../../supabase/functions/_shared/strategy-lab.ts) processed 160,947 warmed-up observations and returned 16,935 proposed setups. After removing overlapping positions, checking eligibility and requiring complete outcomes, the combined comparison scored **2,143 paper trades, 708 profitable (33.0%), mean −0.207R, profit factor 0.65**. Of 1,199 stops, 145 occurred during the first bar. This combines different instruments, dates and bar lengths and weights each trade equally. It is a diagnostic, with no compounding or account sizing.

Each cell shows scored trades / mean net R. Each column simulates its own position history. The combined column permits one position at a time per symbol across all methods. The last column removes the cost and payoff filters while still charging costs. **Never add columns.**

| UTC sample | 5m scalp | 15m intraday | 1h swing | Combined | Combined without filters |
|---|---:|---:|---:|---:|---:|
| Crypto May–Jun 2025 | 545 / −0.324 | 153 / −0.260 | 92 / −0.096 | 579 / −0.268 | 2,664 / −0.334 |
| Crypto Jul 2025 | 248 / −0.335 | 86 / −0.069 | 43 / −0.127 | 186 / −0.201 | 1,417 / −0.352 |
| Crypto Nov 1–26 2026 | 159 / −0.250 | 190 / −0.241 | 90 / +0.091 | 377 / −0.183 | 1,347 / −0.259 |
| FX Feb 9–28 2026 | 251 / −0.330 | 26 / −0.345 | 0 / — | 257 / −0.309 | 373 / −0.332 |
| FX Mar 2026 | 360 / −0.188 | 56 / −0.331 | 1 / −1.000 | 290 / −0.203 | 458 / −0.233 |
| Gold May 2026 | 285 / +0.004 | 29 / −0.021 | 3 / +0.497 | 206 / +0.002 | 238 / +0.032 |
| Gold Jun 2026 | 288 / −0.169 | 35 / +0.243 | 7 / −0.476 | 248 / −0.179 | 261 / −0.063 |

- **Scalp.** Crypto was negative even before fees and funding in all three panels (−0.085, −0.087, −0.017R). Cheaper execution alone would leave a weak entry model. Failed-breakdown recovery in gold went from +0.120R on 75 trades to −0.151R on 72. No historical top-of-book series was available. Book-supported reversals remain untested. VWAP and volume expansion require exchange volume and could only run on crypto.
- **Intraday.** Gold improved from −0.021R to +0.243R in June (35 trades, PF 1.60, +0.236R stressed, +0.180R excluding the best UTC entry day). Trend pullbacks were positive both months on just three and five trades. Keep testing across independent sessions. Crypto opening-range breakouts in July fell from +0.019R to −0.157R under stress.
- **Swing.** November crypto had PF 1.15 and +0.025R stressed. Excluding its strongest day reduced the mean to −0.053R. Daily continuation alone returned +0.592R on 22 proposals scored in November against −0.253R on 13 in July. FX rollovers interrupted warmups. Only 704 of 1,738 hourly bars had sufficient history and one swing qualified and matured. Verify native session availability before interpreting silence as weak opportunity.
- **Filter decision.** Removing the two checks worsened all three crypto and both FX means. Gold improved both months, with June still negative. The two histories admit different subsequent positions. A difference is descriptive and cannot isolate the causal effect of either filter.

## Evidence behind the hypotheses

- [Wen et al.](https://doi.org/10.1016/j.najef.2022.101733) document that intraday crypto momentum and reversals vary with liquidity, jumps and announcements. Separate trend, reversal and session observations. A sweep candle alone cannot identify resting orders.
- [Osler on FX levels](https://www.newyorkfed.org/research/epr/00v06n2/0007osle.html) and [stop cascades](https://www.newyorkfed.org/medialibrary/media/research/staff_reports/sr150.pdf) motivate testing reclaim and sustained continuation separately. [BIS](https://www.bis.org/publications/qr-202512/fx-trade-execution-landscape-through-prism-2025-bis-triennial-survey) describes fragmented OTC trading. Broker quote counts cannot stand in for market-wide traded volume.
- [VWAP execution research](https://arxiv.org/abs/1306.2832) concerns an execution benchmark. A VWAP cross needs its own predictive test. [Cont et al.](https://arxiv.org/abs/1011.6402) examine changing order flow in equities. Their evidence cannot validate a single crypto depth snapshot.
- [Gold price discovery](https://doi.org/10.1002/fut.21775) differs across London spot and New York futures. [Opening-range research](https://doi.org/10.1016/j.frl.2012.09.001) uses a different threshold construction. Neither validates the lab's first-hour range on broker XAUUSD.
- [Time series momentum](https://www.aqr.com/insights/research/journal-article/time-series-momentum) studies longer horizons. Four-hour reversal, daily trend, multi-day breakouts and volatility compression each require separate forward evidence. [Multiple-rule selection bias](https://www.fmg.ac.uk/publications/discussion-papers/data-snooping-technical-trading-rule-performance-and-bootstrap) makes picking the largest cell unsafe.

## Frozen assumptions

The earlier and later panels are **retrospective development periods**, all separated at UTC boundaries with earlier history allowed for warmup only. No parameter search or final holdout. A new prospective sample begins at actual capture. Keep its first complete 5m open after capture and continuous post-entry data separate from this idealized next-frame-open simulation. Withhold incomplete forward outcomes.

- BTC and ETH have 5m data in May–July, plus SOL for 15m and 1h. November 5m covers DOGE only. November 15m and 1h cover ADA, AVAX, BNB, BTC, ETH, LINK, SOL and XRP. BTC/ETH aggregate 5m OHLC must match the independent 15m archive exactly. FX covers GBPUSD and USDJPY. XAUUSD used 14,058,187 Exness bid/ask ticks, restored from two development receipts.
- Pass up to 60 closed bars for 5m and 15m or 150 hourly bars, minimum 32 consecutive observations. Entry uses the next open, with frozen stop and full target. Require a complete 12, 16 or 48 trading-bar horizon respectively. Recognized scheduled closures may extend elapsed time. No missing prices are filled. Stop wins ties, adverse gaps use the worse open and timed exits use the last close. Overlaps lose priority to the earlier entry, then declaration order. Censored eligible proposals reserve the nominal horizon. Reset each comparison at the panel boundary.
- Crypto uses Binance USDⓈ-M last-trade data with 16 / 30 bps base / stress round-trip costs and observed adverse funding through the exit bar. Favorable funding gets no credit. FX and gold enter at ask for longs or bid for shorts and exit on the other side. FX adds $7 / $10 per 100k base units and 1 / 3 bps slippage. Gold adds $0.11 / $0.20 per ounce. Both add 2 / 4 bps swing carry reserves. These are cost scenarios. Exact swaps, latency, depth, news and fills remain unknown.
- One R is initial price risk plus base round-trip costs. At admission, base costs may consume at most half the stop distance and the target must return at least 1R after those costs. Funding is charged only in outcomes. Stress reuses identical trades and denominators. JSON reports each method, overlap, reasons for ineligibility, incomplete paths, first-bar stops, profit factor and best-day sensitivity.

## Reproduce

From the repository root with npm dependencies, Python 3, pandas 2.2.3, NumPy and curl. Reuse available inputs. Missing public archives are the six Binance monthly 5m files and two Exness Gold ZIPs. Gold downloads must match the stored development SHA-256 digests before parsing.

```bash
set -eu
node --import tsx scripts/research/strategy-lab-replay.mjs --self-test
mkdir -p .tmp/lab-gold .tmp/lab-crypto .tmp/lab-nov
tar xzf docs/research/personal-edge-20261127/crypto-source-data.tar.gz -C .tmp/lab-nov
for sym in BTCUSDT ETHUSDT
do
  for m in 05 06 07
  do
    f=".tmp/lab-crypto/$sym-$m"
    test -s "$f.json" && test -s "$f.manifest.json" && continue
    python scripts/research/import-binance-archive.py --market futures/um \
      --symbol "$sym" --timeframe 5m --month "2025-$m" --output "$f.json"
  done
done
python - <<'PY'
import gzip, hashlib, json, pathlib, subprocess, sys
sys.path.insert(0, "scripts/research/execution-frontier")
import acquire
acquire.out = pathlib.Path(".tmp/lab-gold")
refs = json.load(gzip.open("docs/research/execution-frontier-20261114/develop-XAUUSD.json.gz"))["manifests"]
for m in ["2026-05", "2026-06"]:
    ref = next(x for x in refs if x["month"] == m)
    rows = acquire.out / f"XAUUSD-1m-{m}.json"
    if rows.exists() and hashlib.sha256(rows.read_bytes()).hexdigest() == ref["rowsSha256"]:
        continue
    path = acquire.out / f"XAUUSD-{m}.zip"
    if not path.exists():
        url = f"https://ticks.ex2archive.com/ticks/XAUUSD_Raw_Spread/2026/{m[-2:]}/Exness_XAUUSD_Raw_Spread_2026_{m[-2:]}.zip"
        assert url == ref["sourceUrl"]
        subprocess.run(["curl", "-fsS", url, "-o", str(path)], check=True)
    assert hashlib.sha256(path.read_bytes()).hexdigest() == ref["archiveSha256"]
    assert acquire.acquire(("XAUUSD", m))["rowsSha256"] == ref["rowsSha256"]
PY
node --import tsx scripts/research/strategy-lab-replay.mjs > .tmp/lab-results.json
sha256sum .tmp/lab-results.json
```

Reference JSON SHA-256 with the default input paths is `5875453ce03137f9cc44559a0dcd57bd18bebd2e714465e8a2dea9413355fe1b`. The diagnostic rerun checked accounting invariants, the final detector and exact source alignment. No detector parameters were adjusted from replay outcomes.
