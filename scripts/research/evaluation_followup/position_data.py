"""Bounded, checksum-verified hourly snapshots from Binance USD-M position metrics."""
import argparse
import csv
import gzip
import hashlib
import io
import os
import re
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from math import isfinite
from urllib.error import HTTPError, URLError
from urllib.request import urlopen
from zipfile import ZipFile

from paths import OUT, PARENT, STORE
from data import atomic_json, checksum, claim_usage, development_only, read_json

PERIODS = {"train": ("2024-12-22", "2026-01-01"), "prior": ("2023-12-22", "2024-10-01"),
           "internal": ("2025-12-22", "2026-11-01")}
FIELDS = ("sum_open_interest", "count_long_short_ratio", "sum_toptrader_long_short_ratio")
ARCHIVES = STORE / "positioning"


def request(url):
    for attempt in range(5):
        try:
            with urlopen(url, timeout=35) as response:
                return response.read()
        except (HTTPError, URLError, TimeoutError) as err:
            if attempt == 4 or isinstance(err, HTTPError) and err.code not in (429, 500, 502, 503, 504):
                raise
            time.sleep(2**attempt)


def publish(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        name = f.name
        f.write(data)
    os.replace(name, path)


def chunk(job):
    symbol, day = job
    timestamp = int(day.timestamp())
    following = day + timedelta(days=1)
    development_only(day.isoformat(), following.isoformat())
    name = f"{symbol}-metrics-{day:%Y-%m-%d}.zip"
    url = f"https://data.binance.vision/data/futures/um/daily/metrics/{symbol}/{name}"
    dest = ARCHIVES / name
    pin_path = dest.with_suffix(".sha256")
    try:
        pin = pin_path.read_text().strip() if pin_path.is_file() else request(url + ".CHECKSUM").decode().split()[0]
    except HTTPError as err:
        if err.code == 404:
            return dict(url=url, status="missing"), []
        raise
    if not re.fullmatch("[0-9a-f]{64}", pin):
        raise ValueError(f"Invalid source checksum for {name}")
    if not dest.is_file():
        raw = request(url)
        if hashlib.sha256(raw).hexdigest() != pin:
            raise ValueError(f"Archive changed for {name}")
        publish(dest, raw)
        publish(pin_path, (pin+"\n").encode())
    if checksum(dest) != pin:
        raise ValueError(f"Cached archive differs from exchange for {name}")
    ticks = {}
    with ZipFile(dest) as archive, archive.open(archive.namelist()[0]) as member:
        reader = csv.DictReader(io.TextIOWrapper(member, encoding="utf-8-sig"))
        if not set(FIELDS).issubset(reader.fieldnames or []):
            raise ValueError(f"Missing position fields in {name}")
        for row in reader:
            if row["symbol"] != symbol:
                raise ValueError(f"Wrong symbol in {name}")
            dt = datetime.fromisoformat(row["create_time"])
            at = int((dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp())
            if not timestamp <= at < timestamp+86400 or at % 3600 != 3000:
                continue
            values = []
            for key in FIELDS:
                v = float(row[key]) if row[key].strip() else float("nan")
                values.append(v if isfinite(v) and v > 0 else "")
            ticks[at] = [""]*len(FIELDS) if at in ticks else values
    return dict(url=url, sha256=pin, snapshots=len(ticks)), [(t, symbol, *v) for t, v in ticks.items()]


def paths(window):
    return OUT/f"position-{window}.csv.gz", OUT/f"position-{window}-inputs.json.gz"


def restore(window):
    start, end = [datetime.fromisoformat(t).replace(tzinfo=timezone.utc) for t in PERIODS[window]]
    claim_usage(STORE, "crypto", start.isoformat(), end.isoformat(), "development", "evaluation-positioning")
    symbols = read_json(PARENT/"inputs.json")["symbols"]
    jobs = [(s, start+timedelta(days=d)) for d in range((end-start).days) for s in symbols]
    ARCHIVES.mkdir(parents=True, exist_ok=True)
    rows, sources = [], []
    with ThreadPoolExecutor(10) as pool:
        for n, (meta, data) in enumerate(pool.map(chunk, jobs), 1):
            sources.append(meta)
            rows.extend(data)
            if n % 1000 == 0:
                print(f"{window} {n}/{len(jobs)} inputs", flush=True)
    with io.StringIO(newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(("snapshot", "symbol", "oi", "accounts", "top_positions"))
        writer.writerows(sorted(rows))
        normalized = f.getvalue().encode()
    panel, manifest = paths(window)
    from reference import packed
    packet = dict(start=start.isoformat(), end_exclusive=end.isoformat(), sources=sources, rows=len(rows),
                  normalized_sha256=hashlib.sha256(normalized).hexdigest())
    if manifest.is_file() and read_json(manifest) != packet:
        raise ValueError("Source revision differs from registered positioning dataset")
    publish(panel, gzip.compress(normalized, mtime=0))
    packed(manifest, packet)
    verify(window)


def verify(window):
    panel, manifest = paths(window)
    meta = read_json(manifest)
    if checksum(panel, unpack=True) != meta["normalized_sha256"]:
        raise ValueError(f"Positioning panel mismatch for {window}")
    print(f"{window} verified {meta['rows']} snapshots from {len(meta['sources'])} archive requests", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", choices=PERIODS, required=True)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    (restore if args.fetch else verify)(args.window)
