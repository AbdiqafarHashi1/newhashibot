"""Restore the bounded canonical scanner replay from previously verified five-minute sources."""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np
import pandas as pd

from acquire import HERE, checksum, read_json
from panel import FIVE, read_archive, stamp

WIDTHS = {"15m": 3 * FIVE, "1h": 12 * FIVE, "4h": 48 * FIVE, "1d": 288 * FIVE}
MONTHS = ("2025-05", "2025-06", "2025-07", "2025-08")


def build(store, output):
    output.mkdir(parents=True, exist_ok=True)
    manifest = read_json(HERE / "inputs.json")
    members = {month: sorted(r["symbol"] for r in manifest["rosters"][month]["constituents"] if r["symbol"])
               for month in MONTHS[1:]}
    groups = {}
    names = {s for group in members.values() for s in group}
    for item in manifest["archives"]:
        if item["month"] in MONTHS and item["symbol"] in names and item["status"] == "verified":
            groups.setdefault(item["symbol"], []).append(item)
    for symbol, inputs in sorted(groups.items()):
        candles, settlements = [], []
        for item in inputs:
            frame = read_archive(store, item)
            if item["kind"] == "fundingRate":
                settlements.extend([[int(t), str(r)] for t, r in zip(frame.calc_time, frame.last_funding_rate)])
            elif item["kind"] == "klines":
                if not ((frame.open_time % FIVE == 0) & (frame.close_time == frame.open_time + FIVE - 1)).all():
                    raise ValueError(f"Invalid native interval for {symbol}")
                candles.append(frame.set_index("open_time")[["open", "high", "low", "close", "volume", "quote_volume"]])
        if not candles:
            continue
        original = pd.concat(candles).sort_index()
        if not original.index.is_unique or not np.isfinite(original).all().all() or not original.low.gt(0).all():
            raise ValueError(f"Invalid native prices for {symbol}")
        bars = {}
        for label, width in WIDTHS.items():
            grouped = original.groupby((original.index // width + 1) * width)
            agg = grouped.agg({"open":"first","high":"max","low":"min","close":"last","volume":"sum","quote_volume":"sum"})
            complete = agg.loc[grouped.size() == width // FIVE].copy()
            if label == "15m":
                # Gaps break the rolling ticker just as they break the observed candle frame.
                aligned = complete["quote_volume"].reindex(np.arange(complete.index.min(), complete.index.max() + width, width))
                complete["turnover"] = aligned.rolling(96, min_periods=96).sum()
            fields = ["open","high","low","close","volume"] + (["turnover"] if label == "15m" else [])
            bars[label] = [[int(row[0]), *[float(n) if np.isfinite(n) else None for n in row[1:]]]
                           for row in complete[fields].itertuples(index=True, name=None)]
        payload = {"bars": bars, "funding": sorted(settlements)}
        (output / (symbol + ".json.gz")).write_bytes(gzip.compress(json.dumps(payload, separators=(",",":"),
                                                                              allow_nan=False).encode(), mtime=0))
    catalog = {"from": stamp("2025-06-01"), "score_from": stamp("2025-08-01"), "until": stamp("2025-09-01"),
               "members": members, "sources": sorted(s for s in groups if (output / (s + ".json.gz")).exists()),
               "input_sha256": checksum(HERE / "inputs.json")}
    (output / "catalog.json").write_text(json.dumps(catalog, sort_keys=True) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    build(args.store, args.out)
