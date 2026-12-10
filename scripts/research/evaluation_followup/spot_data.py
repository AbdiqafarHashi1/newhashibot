"""Restore or verify the frozen two-venue spot input for Evaluation research."""
import argparse
import csv
import gzip
import hashlib
import io
import json
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from math import isfinite
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zipfile import ZipFile

from paths import OUT, STORE
from data import atomic_json, checksum, claim_usage, development_only, read_json

START = datetime(2023, 10, 1, tzinfo=timezone.utc)
END = datetime(2026, 11, 1, tzinfo=timezone.utc)
ASSETS = ("BTC", "ETH", "SOL")
CACHE = STORE / "spot-confirmation"
PANEL = OUT / "spot-hourly.csv.gz"
MANIFEST = OUT / "spot-inputs.json"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def fetch(url):
    path = CACHE / digest(url.encode())
    if path.exists():
        return path.read_bytes()
    for attempt in range(5):
        try:
            with urlopen(Request(url, headers={"User-Agent": "HashiBot-research/1.0"}), timeout=30) as response:
                data = response.read()
            break
        except (HTTPError, URLError, TimeoutError) as exc:
            if attempt == 4 or (isinstance(exc, HTTPError) and exc.code not in (429, 500, 502, 503, 504)):
                raise
            retry = getattr(exc, "headers", {}) or {}
            time.sleep(max(2**attempt, int(retry.get("Retry-After", 0))))
    tmp = path.with_suffix(".partial")
    tmp.write_bytes(data)
    tmp.replace(path)
    return data


def months():
    at = START
    while at < END:
        following = (at.replace(day=28) + timedelta(days=4)).replace(day=1)
        yield at, following
        at = following


def requests():
    for start, end in months():
        for asset in ASSETS:
            yield "binance", asset, start, end
            first = start
            while first < end:
                last = min(end, first + timedelta(days=10))
                yield "coinbase", asset, first, last
                first = last


def read_chunk(job):
    venue, asset, start, end = job
    development_only(start.isoformat(), end.isoformat())
    if not START <= start < end <= END:
        raise ValueError("Source request outside registered window")
    if venue == "binance":
        symbol = asset + "USDT"
        url = (f"https://data.binance.vision/data/spot/monthly/klines/{symbol}/1h/"
               f"{symbol}-1h-{start:%Y-%m}.zip")
        raw = fetch(url)
        if digest(raw) != fetch(url + ".CHECKSUM").decode().split()[0]:
            raise ValueError(f"Exchange checksum mismatch for {url}")
        with ZipFile(io.BytesIO(raw)) as archive:
            with archive.open(archive.namelist()[0]) as member:
                rows = [(int(r[0]) // (1_000_000 if len(r[0]) == 16 else 1000), r[4])
                        for r in csv.reader(io.TextIOWrapper(member)) if r[0].isdigit()]
    else:
        url = f"https://api.exchange.coinbase.com/products/{asset}-USD/candles?" + urlencode(dict(
            granularity=3600, start=start.strftime("%Y-%m-%dT%H:%M:%SZ"),
            end=(end - timedelta(seconds=1)).strftime("%Y-%m-%dT%H:%M:%SZ")))
        raw = fetch(url)
        rows = [(int(r[0]), r[4]) for r in json.loads(raw) if start.timestamp() <= r[0] < end.timestamp()]
    values = {}
    for at, close in rows:
        if at % 3600 or not start.timestamp() <= at < end.timestamp() or at in values:
            raise ValueError(f"Invalid clock in {url}")
        if not isfinite(float(close)) or float(close) <= 0:
            raise ValueError(f"Invalid price in {url}")
        values[at] = float(close)
    record = dict(venue=venue, asset=asset, start=int(start.timestamp()), end_exclusive=int(end.timestamp()),
                  url=url, source_sha256=digest(raw), hours=len(values))
    return record, [(t, venue, asset, close) for t, close in values.items()]


def restore():
    claim_usage(STORE, "crypto", START.isoformat(), END.isoformat(), "development", "mission-A-spot-confirmation")
    CACHE.mkdir(parents=True, exist_ok=True)
    sources, rows = [], []
    with ThreadPoolExecutor(4) as pool:
        for record, chunk in pool.map(read_chunk, requests()):
            sources.append(record)
            rows.extend(chunk)
    with io.StringIO(newline="") as buf:
        writer = csv.writer(buf, lineterminator="\n")
        writer.writerow(("at", "venue", "asset", "close"))
        writer.writerows(sorted(rows))
        encoded = buf.getvalue().encode()
    raw_hash = digest(encoded)
    if MANIFEST.exists() and read_json(MANIFEST)["normalized_sha256"] != raw_hash:
        raise ValueError("Spot source revision differs from the frozen normalized panel")
    tmp = PANEL.with_suffix(".partial")
    tmp.write_bytes(gzip.compress(encoded, mtime=0))
    tmp.replace(PANEL)
    if not MANIFEST.exists():
        atomic_json(MANIFEST, dict(start=START.isoformat(), end_exclusive=END.isoformat(),
                                   normalized_sha256=raw_hash, rows=len(rows), sources=sources))
    verify()


def verify():
    manifest = read_json(MANIFEST)
    if checksum(PANEL, unpack=True) != manifest["normalized_sha256"]:
        raise ValueError("Normalized spot panel differs from its manifest")
    print(f"Verified {manifest['rows']} closed spot hours across {len(manifest['sources'])} source chunks")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fetch", action="store_true")
    restore() if parser.parse_args().fetch else verify()
