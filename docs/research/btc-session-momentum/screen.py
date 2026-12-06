"""Frozen development-only BTC clock-momentum proxy; no publisher or orders."""
import csv
from datetime import datetime, timezone
import gzip
import json
from pathlib import Path
from statistics import mean
import sys

BAR = 900_000
DAY = BAR * 96
COST_BPS = 16
SOURCE = (Path(__file__).resolve().parents[1] /
          "mission1-qualification-b-20261202/data/klines-BTCUSDT-15m-1746057600000-1754006400000.json.gz")


def evaluate(rows):
    days = {}
    for row in rows:
        ts = row[0]
        bucket = days.setdefault(ts // DAY * DAY, {})
        if ts in bucket:
            raise ValueError("duplicate timestamp")
        bucket[ts] = row
    for day, bucket in sorted(days.items()):
        if set(bucket) != {day + i * BAR for i in range(96)}:
            continue
        candles = [bucket[day + i * BAR] for i in range(96)]
        if any(c[6] != c[0] + BAR - 1 for c in candles):
            raise ValueError("unexpected close timestamp")
        initial = float(candles[0][1])
        first_close = float(candles[1][4])
        direction = (first_close > initial) - (first_close < initial)
        if not direction:
            continue
        date = datetime.fromtimestamp(day / 1000, tz=timezone.utc).date().isoformat()
        end = float(candles[-1][4])
        for delay, i in ((0, 94), (15, 95)):
            entry = float(candles[i][1])
            yield date, delay, direction * (end / entry - 1) * 10000 - COST_BPS


def main():
    with gzip.open(SOURCE, "rt") as file:
        receipts = list(evaluate(json.load(file)))
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(("period", "delay_minutes", "count", "wins", "mean_net_bps"))
    for month in (*sorted({r[0][:7] for r in receipts}), "ALL"):
        for delay in (0, 15):
            values = [r[2] for r in receipts if r[1] == delay and
                      (month == "ALL" or r[0].startswith(month))]
            writer.writerow((month, delay, len(values), sum(x > 0 for x in values),
                             f"{mean(values):.4f}" if values else ""))


if __name__ == "__main__":
    main()
