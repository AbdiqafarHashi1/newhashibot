"""Offline fixed-window FX local-hours screen; from repository root."""
import gzip
import json
from datetime import datetime
from pathlib import Path
from statistics import mean
from zoneinfo import ZoneInfo

INPUT = Path("docs/research/mission1-forex-20261203/data")
# Predeclared mechanism motivated by Breedon/Ranaldo (SNB WP 2011/04).
# Not a reconstruction of their portfolio; no drift/indicator fit.
CASES = {
    "GBPUSD": ("Europe/London", 490, 670, 670, 850, -1),
    "USDJPY": ("Asia/Tokyo", 550, 730, 730, 910, 1),
}
DELAYS = (0, 5, 15)
COST_BPS = {"base": 1.7, "stress": 4.0}

def pay(side, x, y):
    bid, ask = x["open"], x["ask_open"]
    denominator = (bid + ask) / 2
    return (y["open"] - ask if side == 1 else bid - y["ask_open"]) / denominator * 1e4

def run():
    reports = {}
    for symbol, (tz, first, close, place_open, place_close, side) in CASES.items():
        source = {}
        for month in ("02", "03"):
            with gzip.open(INPUT / f"{symbol}-5m-2026-{month}.json.gz", "rt") as f:
                for row in json.load(f):
                    time = datetime.fromisoformat(row["open_time"]).astimezone(ZoneInfo(tz))
                    day = time.date().isoformat()
                    if not ("2026-02-09" <= day <= "2026-03-31") or time.weekday() > 4:
                        continue
                    if not (0 < row["open"] <= row["ask_open"]):
                        continue
                    minute = time.hour * 60 + time.minute
                    days = source.setdefault(day, {})
                    assert minute not in days
                    days[minute] = row
        receipts = []
        for day, rows in sorted(source.items()):
            needed = set([close, place_close] + [t+d for t in (first, place_open) for d in DELAYS])
            if not needed.issubset(rows):
                continue
            for delay in DELAYS:
                receipts.append(dict(day=day, delay=delay,
                    primary=pay(side, rows[first+delay], rows[close]),
                    reversed=pay(-side, rows[first+delay], rows[close]),
                    placebo=pay(side, rows[place_open+delay], rows[place_close])))
        results = []
        for period in ("2026-02", "2026-03", "2026"):
            for delay in DELAYS:
                ds = [r for r in receipts if r["delay"] == delay and r["day"].startswith(period)]
                r = {"period": period, "delay": delay, "n": len(ds)}
                for arm in ("primary", "placebo", "reversed"):
                    r[arm] = {c:mean(x[arm]-v for x in ds) if ds else None
                              for c,v in COST_BPS.items()}
                results.append(r)
        gate = all(r["n"] >= 12 and r["primary"]["stress"] > 0 and r["primary"]["stress"] > r["placebo"]["stress"]
                   for r in results if r["delay"] == 0 and r["period"] != "2026")
        reports[symbol] = dict(gate_passed=gate, results=results, receipts=receipts)
    return reports

if __name__ == "__main__":
    assert abs(pay(1,{"open":100,"ask_open":101},{"open":103,"ask_open":104})-2/100.5*1e4)<1e-8
    assert abs(pay(-1,{"open":100,"ask_open":101},{"open":103,"ask_open":104})+4/100.5*1e4)<1e-8
    print(json.dumps(run(), indent=2, allow_nan=False))
