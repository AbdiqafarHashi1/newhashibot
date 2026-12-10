"""Restore only the pinned signal-mode panel and build closed scanner bars."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
from pathlib import Path

from acquire import HERE, RESEARCH, archive, checksum, claim_usage, read_json
from panel import FIVE, HOUR
from profit_proposals import BLOCKS, aggregate, native_bars

REPORT = RESEARCH / "crypto-vip-signal-mode"
FOLDS = ("discovery", "december", "winter")
SOURCE = HERE / "spot-flow-inputs.json"
SYMBOLS = read_json(RESEARCH / "commercial-foundation/dated-universe.json")["selected"][:10]


def manifest(fold):
    if fold not in FOLDS:
        raise ValueError("Outside Signal Mode development dates")
    if fold == "winter" and not (REPORT / "selection.json").is_file():
        raise ValueError("Freeze the selection before opening internal transfer")
    _, end, block = BLOCKS[fold]
    source = read_json(SOURCE)[block]
    rows = [r for r in source["archives"] if r["symbol"] in SYMBOLS and
            r["kind"] in ("klines", "fundingRate") and r["month"] < end[:7]]
    months = [m for m in source["rosters"] if m < end[:7]]
    keys = {(r["symbol"], r["month"], r["kind"]) for r in rows}
    expected = {(s, m, k) for s in SYMBOLS for m in months for k in ("klines", "fundingRate")}
    if len(SYMBOLS) != 10 or keys != expected or len(rows) != len(keys) or any(r["status"] != "verified" for r in rows):
        raise ValueError("Incomplete dated panel")
    return {**source, "archives": rows}


def restore(store, fold):
    selected = manifest(fold)
    end = BLOCKS[fold][1] + "T00:00:00Z"
    claim_usage(store, "crypto", selected["start"], end, "development", "vip-signal-mode")

    def get(row):
        path = store / "objects" / row["sha256"]
        if path.is_file() and checksum(path) == row["sha256"]:
            return path.stat().st_size
        archive((row["symbol"], row["month"], row["kind"]), store, row)
        return path.stat().st_size

    with ThreadPoolExecutor(max_workers=4) as pool:
        sizes = list(pool.map(get, selected["archives"]))
    print(f"{fold}: {len(sizes)} verified objects, {sum(sizes):,} compressed bytes")


def prepare(store, fold, end):
    records = manifest(fold)["archives"]
    directory = store / "scanner" / fold
    directory.mkdir(exist_ok=True, parents=True)
    for symbol in SYMBOLS:
        native = native_bars(store, records, symbol, end)
        frames = {}
        for tf, width in (("15m", 3 * FIVE), ("1h", HOUR), ("4h", 4 * HOUR)):
            bars = aggregate(native, width)
            bars.t += width
            frames[tf] = bars.values.tolist()
        encoded = json.dumps(frames, separators=(",", ":"), allow_nan=False).encode()
        (directory / (symbol + ".json.gz")).write_bytes(gzip.compress(encoded, compresslevel=1, mtime=0))
    return directory


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", required=True, type=Path)
    parser.add_argument("fold", choices=FOLDS, nargs="+")
    args = parser.parse_args()
    for name in args.fold:
        restore(args.store, name)
