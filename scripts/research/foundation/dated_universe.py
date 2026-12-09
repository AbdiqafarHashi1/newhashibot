"""Construct one development roster from a dated public ranking and the preceding day's USD-M trading."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import csv
import io
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import urlopen
from zipfile import ZipFile

from data import RESEARCH, locked, materialize, read_json, records
from universe import DAY, rank

ROSTER = "https://coinmarketcap.com/historical/20250525/"
START = 1748649600000  # 2025-05-31 00:00 UTC
END = START + DAY
BASE = "https://data.binance.vision/data/futures/um/daily/klines/"
PIN = RESEARCH / "commercial-foundation/dated-universe.json"
STABLE = {"USDT", "USDC", "DAI", "USDE"}


def constituents(html):
    payload = json.loads(re.search(r'__NEXT_DATA__"[^>]*>(.*?)</script', html, re.S)[1])["props"]
    if payload["pageProps"]["dateWithHyphens"] != "2025-05-25":
        raise ValueError("Roster date changed")
    history = json.loads(payload["initialState"])["cryptocurrency"]["listingHistorical"]["data"]
    rows = sorted((r for r in history if 1 <= r["cmcRank"] <= 35), key=lambda r: r["cmcRank"])
    if [r["cmcRank"] for r in rows] != list(range(1, 36)) or len({r["symbol"].upper() for r in rows}) != 35:
        raise ValueError("Missing or ambiguous dated constituent")
    return [dict(rank=r["cmcRank"], asset_id=r["id"], asset=r["name"], ticker=r["symbol"]) for r in rows]


def daily_volume(rows, width):
    if [int(r[0]) for r in rows] != list(range(START, END, width)):
        raise ValueError("Incomplete prior-day turnover")
    if any(int(r[6]) + 1 != int(r[0]) + width for r in rows):
        raise ValueError("Incorrect close time")
    volumes = [float(r[7]) for r in rows]
    if any(v < 0 or not (v < float("inf")) for v in volumes):
        raise ValueError("Invalid quote turnover")
    return sum(volumes)


def build(cache, html, pinned):
    roster = constituents(html)
    if pinned and [{k: r[k] for k in ("rank","asset_id","asset","ticker")} for r in pinned["constituents"]] != roster:
        raise ValueError("Historical constituent list differs from the frozen snapshot")
    retained = {r["instrument"]: r for r in records() if r["path"] and r["timeframe"] == "15m"}
    old = {r["ticker"]: r for r in pinned["constituents"]} if pinned else {}

    def measure(r):
        ticker = r["ticker"].upper()
        if ticker in STABLE:
            return dict(r, disposition="stablecoin excluded by protocol")
        symbol = ({"SHIB": "1000SHIB", "PEPE": "1000PEPE"}.get(ticker, ticker)) + "USDT"
        if symbol in retained:
            rec = retained[symbol]
            bars = [row for row in read_json(materialize(rec, cache)) if START <= row[0] < END]
            return dict(r, symbol=symbol, disposition="observed", source=rec["path"], sha256=rec["sha256"],
                        quote_volume_usdt=daily_volume(bars, 900000))
        url = BASE + f"{symbol}/1h/{symbol}-1h-2025-05-31.zip"
        prior = old.get(r["ticker"], {})
        if pinned and prior.get("disposition") != "observed":
            return prior
        try:
            digest = prior.get("sha256")
            if not digest:
                with urlopen(url + ".CHECKSUM", timeout=20) as response:
                    digest = response.read().decode().split()[0]
                if not re.fullmatch("[a-fA-F0-9]{64}", digest):
                    raise ValueError("Expected a published SHA-256")
            rec = dict(start="2025-05-31T00:00:00Z", end_exclusive="2025-06-01T00:00:00Z",
                       sha256=digest, path=None, urls=[url], hash_unit="archive")
            local = materialize(rec, cache, fetch=True)
            with ZipFile(local) as archive:
                if len(archive.namelist()) != 1:
                    raise ValueError("Unexpected archive members")
                with archive.open(archive.namelist()[0]) as file:
                    rows = list(csv.reader(io.TextIOWrapper(file, encoding="utf-8")))
            if rows and rows[0][0] == "open_time":
                rows = rows[1:]
            return dict(r, symbol=symbol, disposition="observed", source=url, sha256=digest,
                        quote_volume_usdt=daily_volume(rows, 3600000))
        except HTTPError as error:
            if pinned:
                raise
            return dict(r, symbol=symbol, source=url, disposition=f"archive unverified (HTTP {error.code})")

    with ThreadPoolExecutor(max_workers=4) as pool:
        observations = list(pool.map(measure, roster))
    observed = [r for r in observations if r["disposition"] == "observed"]
    # Eligibility is observed full prior-day trading in the selected USDT product, not later survival.
    membership = [dict(symbol=r["symbol"], effective_at=START, known_at=END, status="listed") for r in observed]
    volumes = [dict(symbol=r["symbol"], open=START, end=END, known_at=END, quote_volume_usdt=r["quote_volume_usdt"])
               for r in observed]
    result = rank(END, membership, volumes, 25)
    return dict(as_of="2025-06-01T00:00:00Z", roster_source=ROSTER, constituents=observations,
                eligible_observed=result["eligible"], selected=result["selected"],
                scope="Top 35 by archived May 25 market cap, excluding four fixed stablecoins. "
                      "Rank verified prior-day USD-M USDT contract turnover. Two explicit 1000-unit contracts. "
                      "Unverified archives are exclusions with unknown eligibility. No full-exchange claim.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--roster-html", type=Path, help="Cached public snapshot page")
    args = parser.parse_args()
    # Persist the dated public source outside Git. Parallel missions share this file.
    page = args.cache / "sources/coinmarketcap-20250525.html"
    with locked(args.cache / "locks/coinmarketcap-20250525"):
        if args.roster_html:
            html = args.roster_html.read_text()
        elif page.is_file():
            html = page.read_text()
        else:
            with urlopen(ROSTER, timeout=30) as reply:
                html = reply.read().decode()
            constituents(html)
            page.parent.mkdir(parents=True, exist_ok=True)
            with TemporaryDirectory(dir=page.parent) as folder:
                tmp = Path(folder) / "page"
                tmp.write_text(html)
                tmp.replace(page)
    print(json.dumps(build(args.cache, html, read_json(PIN) if PIN.exists() else None), indent=2))


if __name__ == "__main__":
    main()
