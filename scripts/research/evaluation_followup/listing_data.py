"""Pin bounded launch censuses, independent cash witnesses and first exchange archives."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
import json
from urllib.parse import urlencode
from xml.etree.ElementTree import fromstring

import pandas as pd

from standalone_data import OUTPUT, PERIODS, STORE, interval
from dated_contracts import DAY, archive_job
from position_data import publish, request
from evaluation_replay import packed, read_json
from data import claim_usage

CASH_VENUES = ("binance", "okex", "coinbase", "kraken", "bybit-spot")
EXCLUDED = {"USDT", "USDC", "FDUSD", "TUSD", "USDE", "USDD", "DAI", "FRAX", "PYUSD", "USDP",
            "USDS", "USD1", "USDF", "USDX", "USDU", "PAXG", "XAUT"}
S3 = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?"


def epoch(value):
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())


def cash_base(pair):
    for suffix in ("-USDT", "-USDC", "-USD", "/USDT", "/USDC", "/USD", "USDT", "USDC", "USD"):
        if pair.endswith(suffix):
            return pair[:-len(suffix)]
    return None


def catalog(venue):
    cache = STORE / "launch-catalog"
    cache.mkdir(exist_ok=True)
    path = cache / (venue + ".json")
    url = "https://api.tardis.dev/v1/exchanges/" + venue
    if not path.exists():
        publish(path, request(url))
    raw = path.read_bytes()
    rows = json.loads(raw)["datasets"]["symbols"]
    return rows, dict(url=url, sha256=sha256(raw).hexdigest(), catalog_records=len(rows))


def witnesses(records, at, before=None):
    return [r for r in records if r["since"] + DAY <= (at if before is None else before) and at < r["until"]]


def census(window):
    path = OUTPUT / f"listings-{window}-census.json.gz"
    if path.exists():
        return read_json(path)
    _, a, b = interval(window)
    start, end = int(a.timestamp()), int(b.timestamp())
    refs, receipts = {}, {}
    for venue in ("binance-futures", *CASH_VENUES):
        refs[venue], receipts[venue] = catalog(venue)
    cash = defaultdict(list)
    for venue in CASH_VENUES:
        for row in refs[venue]:
            base = cash_base(row["id"])
            if base and row["type"] == "spot" and "trades" in row["dataTypes"] and epoch(row["availableSince"]) < end:
                until = min(end, epoch(row["availableTo"])) if row.get("availableTo") else end
                if until >= start:
                    cash[base].append(dict(venue=venue, pair=row["id"], since=epoch(row["availableSince"]), until=until))
    rows = []
    for row in refs["binance-futures"]:
        symbol = row["id"]
        since = epoch(row["availableSince"])
        if row["type"] != "perpetual" or not symbol.endswith("USDT") or not start <= since < end:
            continue
        base = symbol[:-4]
        reason = None
        if not symbol.isascii() or not symbol.isalnum():
            reason = "non-ascii-or-nonalphanumeric"
        elif base in EXCLUDED:
            reason = "stablecoin-or-metal"
        elif not any(r["since"] + DAY <= since + 6*DAY and r["until"] > since for r in cash[base]):
            reason = "no-contemporaneous-cash-candidate"
        rows.append(dict(symbol=symbol, since=since, cash=cash[base], excluded=reason))
    if len({r["symbol"] for r in rows}) != len(rows):
        raise ValueError("Repeated perpetual ID in bounded census")
    result = dict(start=start, end=end, catalogs=receipts, launches=sorted(rows, key=lambda x: (x["since"], x["symbol"])))
    packed(path, result)
    return result


def first_month(symbol):
    prefix = f"data/futures/um/monthly/klines/{symbol}/15m/"
    url = S3 + urlencode({"list-type":"2", "prefix":prefix, "max-keys":1})
    root = fromstring(request(url))
    key = root.findtext(".//{*}Key")
    if key is None:
        return dict(first_key=None, index_url=url)
    expected = prefix + symbol + "-15m-"
    if not key.startswith(expected) or not key.endswith(".zip"):
        raise ValueError("Unexpected first exchange archive " + key)
    return dict(first_key=key, month=key[len(expected):-4], index_url=url)


def inputs(window):
    _, a, b = interval(window)
    claim_usage(STORE, "crypto", a.isoformat(), b.isoformat(), "development", "evaluation-new-perpetuals")
    path = OUTPUT / f"listings-{window}-inputs.json.gz"
    if path.exists():
        return read_json(path)
    cap = census(window)
    allowed = {d.strftime("%Y-%m") for d in pd.date_range(a,b,freq="MS",inclusive="left")}
    cases = [r for r in cap["launches"] if not r["excluded"]]
    jobs = []
    with ThreadPoolExecutor(10) as pool:
        refs = dict(zip((r["symbol"] for r in cases),pool.map(first_month,(r["symbol"] for r in cases)),strict=True))
    for r in cases:
        s = r["symbol"]
        ref = refs[s]
        month = ref.get("month")
        if month not in allowed:
            ref["excluded"] = "first-archive-outside-period-or-absent"
            continue
        since = pd.Timestamp(r["since"], unit="s", tz="UTC")
        low, high = since-pd.Timedelta(days=2), since+pd.Timedelta(days=2)
        if not low.strftime("%Y-%m") <= month <= high.strftime("%Y-%m"):
            ref["excluded"] = "first-archive-disagrees-with-catalog"
            continue
        lo = pd.Timestamp(month+"-01",tz="UTC")
        hi = min(high+pd.Timedelta(days=12),b-pd.Timedelta(seconds=1))
        for m in pd.date_range(lo,hi,freq="MS"):
            jobs.extend((s,kind,step,m.strftime("%Y-%m")) for kind,step in
                        (("klines","15m"),("markPriceKlines","1h"),("fundingRate","")))
    with ThreadPoolExecutor(10) as pool:
        records = list(pool.map(archive_job,jobs))
    result = dict(first_archives=refs, objects=records)
    packed(path,result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", choices=PERIODS, required=True)
    window = parser.parse_args().window
    data = inputs(window)
    print(window, len(data["first_archives"]), "first-archive checks,",len(data["objects"]),"market sources",flush=True)
