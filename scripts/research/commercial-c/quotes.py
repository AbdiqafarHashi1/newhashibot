"""Prepare the declared Exness quote panel. Archive bytes and minute arrays stay in scratch."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import shutil
import sys
import urllib.request
import zipfile

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "foundation"))
from data import claim_usage, checksum, month_bounds, records, atomic_json

CACHE = Path(".tmp/commercial-c")
OUT = Path("docs/research/commercial-C-20261209")
SYMBOLS = "XAUUSD GBPUSD USDJPY EURUSD XAGUSD AUDUSD USDCAD USDCHF NZDUSD EURGBP EURJPY GBPJPY AUDJPY GBPCHF".split()
MONTHS = ("2026-02", "2026-03", "2026-09", "2026-10")
TRANSFER_MONTHS = ("2026-04", "2026-05")
COLUMNS = "bid high low close ask ask_high ask_low ask_close ticks first_ms last_ms".split()


def digest_rows(frame):
    # Stable uncompressed encoding across compression levels.
    return hashlib.sha256(np.ascontiguousarray(frame, dtype="<f8").tobytes()).hexdigest()


def normalize(archive, symbol, month):
    start, end = (pd.Timestamp(v).value // 10**6 for v in month_bounds(month))
    pieces, day_blocks = [], []
    previous = None
    with zipfile.ZipFile(archive) as z:
        members = [m for m in z.namelist() if m.lower().endswith(".csv")]
        if len(members) != 1:
            raise ValueError("Expected one quote member")
        with z.open(members[0]) as csv:
            for chunk in pd.read_csv(csv, usecols=["Symbol", "Timestamp", "Bid", "Ask"], chunksize=250_000):
                if not chunk.Symbol.eq(symbol + "_Raw_Spread").all():
                    raise ValueError("Wrong broker variant")
                t = pd.to_datetime(chunk.Timestamp, utc=True, format="mixed").to_numpy(dtype="datetime64[ms]").astype("int64")
                bid, ask = chunk.Bid.to_numpy(), chunk.Ask.to_numpy()
                if not (np.isfinite(bid).all() and np.isfinite(ask).all() and (bid > 0).all()
                        and (ask >= bid).all() and (t >= start).all() and (t < end).all()):
                    raise ValueError("Invalid clock or bid/ask")
                clock = np.r_[previous, t] if previous is not None else t
                days = clock // 86_400_000
                if np.any((np.diff(clock) < 0) & (np.diff(days) == 0)):
                    raise ValueError("Within-day quote inversion")
                previous = t[-1]
                for d in days[np.r_[True, np.diff(days) != 0]]:
                    if not day_blocks or d != day_blocks[-1]:
                        if d in day_blocks:
                            raise ValueError("Repeated UTC day block")
                        day_blocks.append(int(d))
                minute = t // 60_000
                first = np.r_[0, 1 + np.flatnonzero(np.diff(minute))]
                last = np.r_[first[1:], len(t)] - 1
                pieces.append(pd.DataFrame(np.column_stack((
                    bid[first], np.maximum.reduceat(bid, first), np.minimum.reduceat(bid, first), bid[last],
                    ask[first], np.maximum.reduceat(ask, first), np.minimum.reduceat(ask, first), ask[last],
                    last - first + 1, t[first], t[last])), index=minute[first], columns=COLUMNS))
    # Reorder unique whole-day blocks only; preserve order within each day, including tied ticks.
    agg = dict(zip(COLUMNS, ("first", "max", "min", "last", "first", "max", "min", "last", "sum", "first", "last")))
    bars = pd.concat(pieces).groupby(level=0, sort=True).agg(agg)
    return np.column_stack((bars.index, bars.values)), day_blocks != sorted(day_blocks)


def prepare(job, pins, committed):
    s, m = job
    variant = s + "_Raw_Spread"
    year, month = m.split("-")
    name = f"Exness_{variant}_{year}_{month}.zip"
    url = f"https://ticks.ex2archive.com/ticks/{variant}/{year}/{month}/{name}"
    root = CACHE / "quotes"
    path = root / f"{s}-{m}.npz"
    meta = path.with_suffix(".json")
    archive = root / name
    prior = committed.get((s, m), {})
    expected = prior.get("archive_sha256") or pins.get(url)
    implementation = checksum(HERE / "quotes.py")
    if meta.exists() and path.exists():
        record = json.loads(meta.read_text())
        if (record["parser_sha256"] == implementation and (not expected or record["archive_sha256"] == expected)
                and archive.exists() and checksum(archive) == record["archive_sha256"]
                and digest_rows(np.load(path)["rows"]) == record["rows_sha256"]):
            return record
    if not archive.exists():
        part = archive.with_suffix(".part")
        req = urllib.request.Request(url, headers={"User-Agent": "HashiBot-research/1.0"})
        with urllib.request.urlopen(req, timeout=150) as response, part.open("wb") as out:
            shutil.copyfileobj(response, out)
        if expected and checksum(part) != expected:
            raise ValueError(f"Source revision at {url}")
        part.replace(archive)
    raw_hash = checksum(archive)
    if expected and raw_hash != expected:
        raise ValueError(f"Archive changed: {url}")
    rows, reordered = normalize(archive, s, m)
    result = dict(symbol=s, month=m, source="Exness Raw Spread", url=url, archive_sha256=raw_hash,
                  rows_sha256=digest_rows(rows), parser_sha256=implementation, minutes=len(rows),
                  ticks=int(rows[:, 9].sum()), first_quote_ms=int(rows[0, 10]), last_quote_ms=int(rows[-1, 11]),
                  unique_utc_days_reordered=reordered)
    if prior and prior["rows_sha256"] != result["rows_sha256"]:
        raise ValueError("Normalized quote revision")
    tmp = path.with_suffix(".partial.npz")
    np.savez_compressed(tmp, rows=rows)
    tmp.replace(path)
    atomic_json(meta, result)
    print(s, m, result["ticks"], flush=True)
    return result


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--months", nargs="+", choices=MONTHS+TRANSFER_MONTHS, default=list(MONTHS))
    p.add_argument("--symbols", nargs="+", choices=SYMBOLS, default=SYMBOLS)
    args = p.parse_args()
    root = CACHE / "quotes"
    root.mkdir(parents=True, exist_ok=True)
    for m in args.months:
        for market in ("fx", "gold"):
            claim_usage(CACHE, market, *month_bounds(m), "development", "Mission-C")
    pins = {u: r["sha256"] for r in records() if r["venue"] == "Exness Raw Spread" and r["hash_unit"] == "archive" for u in r["urls"]}
    manifest = OUT / "data-manifest.json"
    committed = {(r["symbol"], r["month"]): r for r in json.loads(manifest.read_text())["inputs"]} if manifest.exists() else {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {(s, m): pool.submit(prepare, (s, m), pins, committed) for m in args.months for s in args.symbols}
        failures = {}
        for job, task in futures.items():
            try:
                task.result()
            except Exception as exc:
                failures[str(job)] = str(exc)
        if failures:
            raise SystemExit(json.dumps(failures, indent=2))


if __name__ == "__main__":
    main()

