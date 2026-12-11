"""Restore the bounded Mission B rosters and exchange archives. No credentials or live APIs."""
import argparse
import calendar
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import json
from pathlib import Path
import re
import sys
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

search_path = sys.path.copy()
try:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "foundation"))
    from data import RESEARCH, ROOT, atomic_json, checksum, claim_usage, materialize, read_json
    from campaign import screen_prepared
finally:
    # The legacy holdout validator imports from directories containing inspect.py and replay.py.
    sys.path[:] = search_path

HERE = RESEARCH / "commercial-B-20261209"
START = "2025-05-01T00:00:00Z"
END = "2025-12-01T00:00:00Z"
MONTHS = [f"2025-{i:02d}" for i in range(5, 12)]
STABLE = {"USDT", "USDC", "DAI", "USDE", "USDS", "USD1", "PYUSD", "FDUSD", "USDG", "BUIDL", "USDTB"}
MULTIPLIER = {"PEPE": "1000PEPE", "SHIB": "1000SHIB", "BONK": "1000BONK"}
ARCHIVE = "https://data.binance.vision/data/futures/um/monthly"


def source(url):
    for attempt in range(4):
        try:
            with urlopen(url, timeout=35) as response:
                return response.read()
        except (HTTPError, URLError, TimeoutError) as error:
            if isinstance(error, HTTPError) and error.code == 404:
                raise
            if attempt == 3:
                raise
            sleep(2 ** attempt)


def snapshot_date(month):
    first = date.fromisoformat(month + "-01")
    # A Sunday snapshot needs to close, then age at least one full day.
    latest = first - timedelta(days=2)
    return latest - timedelta(days=(latest.weekday() - 6) % 7)


def roster(month):
    day = snapshot_date(month)
    url = f"https://coinmarketcap.com/historical/{day:%Y%m%d}/"
    if month == "2025-06":
        pinned = read_json(RESEARCH / "commercial-foundation/dated-universe.json")
        assert pinned["roster_source"] == url
        rows = [{k: row[k] for k in ("rank", "asset_id", "ticker", "asset")} for row in pinned["constituents"]]
    else:
        match = re.search(rb'__NEXT_DATA__"[^>]*>(.*?)</script', source(url), re.S)
        props = json.loads(match[1])["props"]
        if props["pageProps"]["dateWithHyphens"] != day.isoformat():
            raise ValueError(f"Wrong ranking date from {url}")
        history = json.loads(props["initialState"])["cryptocurrency"]["listingHistorical"]["data"]
        rows = [dict(rank=r["cmcRank"], asset_id=r["id"], ticker=r["symbol"], asset=r["name"])
                for r in sorted(history, key=lambda r: r["cmcRank"]) if 1 <= r["cmcRank"] <= 35]
    if [r["rank"] for r in rows] != list(range(1, 36)) or len({r["ticker"].upper() for r in rows}) != 35:
        raise ValueError(f"Incomplete or ambiguous panel {url}")
    for row in rows:
        ticker = row["ticker"].upper()
        row["symbol"] = None if ticker in STABLE else MULTIPLIER.get(ticker, ticker) + "USDT"
    return dict(url=url, source_date=day.isoformat(), constituents=rows)


def archive(task, cache, pinned=None):
    symbol, month, kind = task
    suffix = {"klines":"5m", "fundingRate":"fundingRate", "premiumIndexKlines":"1h"}[kind]
    name = f"{symbol}-{suffix}-{month}.zip"
    path = f"{kind}/{symbol}/" + (suffix+"/" if kind != "fundingRate" else "") + name
    url = f"{ARCHIVE}/{path}"
    record = dict(symbol=symbol, month=month, kind=kind, url=url)
    if pinned is not None:
        if any(pinned[k] != v for k, v in record.items()):
            raise ValueError("Archive identity changed")
        if pinned["status"] == "HTTP 404":
            return pinned
        digest = pinned["sha256"]
    else:
        try:
            parts = source(url + ".CHECKSUM").decode().split()
        except HTTPError as error:
            if error.code == 404:
                return dict(record, status="HTTP 404")
            raise
        if len(parts) != 2 or parts[1].lstrip("*") != name or not re.fullmatch("[0-9a-f]{64}", parts[0]):
            raise ValueError(f"Invalid checksum for {name}")
        digest = parts[0]
    first = date.fromisoformat(month + "-01")
    end = first + timedelta(days=calendar.monthrange(first.year, first.month)[1])
    row = dict(start=f"{first}T00:00:00Z", end_exclusive=f"{end}T00:00:00Z", path=None,
               urls=[url], sha256=digest, hash_unit="archive")
    for attempt in range(4):
        try:
            materialize(row, cache, fetch=True)
            break
        except (HTTPError, URLError, TimeoutError):
            if attempt == 3:
                raise
            sleep(2 ** attempt)
    return dict(record, status="verified", sha256=digest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", required=True, type=Path)
    args = parser.parse_args()
    claim_usage(args.store, "crypto", START, END, "development", "mission-B")
    target = HERE / "inputs.json"
    pin = read_json(target) if target.exists() else None
    panels = pin["rosters"] if pin else {m: roster(m) for m in MONTHS[1:]}
    symbols = sorted({r["symbol"] for panel in panels.values() for r in panel["constituents"] if r["symbol"]})
    # Previous-month inputs support causal warmup, following months track existing positions
    # after a roster removal. Archive availability never selects the historical universe.
    tasks = [(s, m, k) for s in symbols for m in MONTHS for k in ("klines", "fundingRate")]
    known = {(r["symbol"], r["month"], r["kind"]): r for r in pin["archives"]} if pin else {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        archives = list(pool.map(lambda task: archive(task, args.store, known.get(task)), tasks))
    manifest = dict(start=START, end_exclusive=END, rosters=panels, archives=archives)
    if pin and pin != manifest:
        raise ValueError("Input manifest changed")
    if not pin:
        atomic_json(target, manifest)
    print(f"{len(symbols)} contracts, {len(archives)} archive checks, "
          f"{sum(r['status'] == 'verified' for r in archives)} verified; manifest {checksum(target)}")


if __name__ == "__main__":
    main()
