"""Public Binance Spot one-minute executed volume, kept separate from subscriber quotes."""
import argparse
from functools import lru_cache
import json
import re
import urllib.request
import zipfile

import numpy as np
import pandas as pd

from quotes import CACHE, atomic_json, checksum, claim_usage, month_bounds
from session_study import REPORT

MARKETS = {"EURUSDT": ("EURUSD", "EURGBP", "EURJPY"), "PAXGUSDT": ("XAUUSD",)}
MONTHS = {"discovery": ["2026-02", "2026-03"], "transfer": ["2026-04", "2026-05"]}
ROOT = CACHE / "spot-flow"


def source(symbol, month):
    if symbol not in MARKETS or month not in sum(MONTHS.values(), []):
        raise ValueError("Undeclared venue or month")
    name = f"{symbol}-1m-{month}.zip"
    return f"https://data.binance.vision/data/spot/monthly/klines/{symbol}/1m/{name}"


def acquire(symbol, month, prior):
    url = source(symbol, month)
    path = ROOT / url.rsplit("/", 1)[1]
    if prior and path.exists() and checksum(path) == prior["sha256"]:
        return prior
    with urllib.request.urlopen(url + ".CHECKSUM", timeout=45) as response:
        vendor = response.read(1024).decode().strip().split()
    if len(vendor) != 2 or not re.fullmatch("[0-9a-f]{64}", vendor[0]) or vendor[1].lstrip("*") != path.name:
        raise ValueError("Invalid Binance checksum receipt")
    if prior and vendor[0] != prior["sha256"]:
        raise ValueError(f"Source revision at {url}")
    if not path.exists() or checksum(path) != vendor[0]:
        import shutil
        tmp = path.with_suffix(".part")
        with urllib.request.urlopen(url, timeout=90) as response, tmp.open("wb") as out:
            shutil.copyfileobj(response, out)
        if checksum(tmp) != vendor[0]:
            raise ValueError(f"Corrupt download: {url}")
        tmp.replace(path)
    return dict(symbol=symbol, month=month, url=url, sha256=vendor[0], checksum_url=url + ".CHECKSUM")


def fetch_phase(period, symbols):
    ROOT.mkdir(parents=True, exist_ok=True)
    path = REPORT / f"spot-{period}-inputs.json"
    pins = json.loads(path.read_text()) if path.exists() else {}
    for m in MONTHS[period]:
        claim_usage(CACHE, "crypto", *month_bounds(m), "development", "Mission-C")
        for s in symbols:
            key = f"{s}-{m}"
            pins[key] = acquire(s, m, pins.get(key))
            atomic_json(path, pins)
            print(key, pins[key]["sha256"], flush=True)


def minute_data(record):
    s, m = record["symbol"], record["month"]
    path = ROOT / source(s, m).rsplit("/", 1)[1]
    if checksum(path) != record["sha256"]:
        raise ValueError(f"Archive mismatch: {path.name}")
    with zipfile.ZipFile(path) as z:
        if z.namelist() != [path.stem + ".csv"]:
            raise ValueError("Unexpected market archive member")
        with z.open(z.namelist()[0]) as f:
            data = pd.read_csv(f, header=None)
    if data.shape[1] != 12 or data.empty:
        raise ValueError("Invalid Binance kline schema")
    opens = data[0].to_numpy(dtype=np.int64)
    begin, end = [pd.Timestamp(v).value // 1_000 for v in month_bounds(m)]
    if (np.any(np.diff(opens) <= 0) or opens.min() < begin or opens.max() >= end or np.any(opens % 60_000_000)
            or not np.array_equal(data[6].to_numpy(), opens + 59_999_999)):
        raise ValueError("Unexpected Binance spot microsecond clock")
    values = data[[1, 2, 3, 4, 7, 10]].to_numpy(dtype=float)
    op, hi, lo, close, quote, buy = values.T
    if (not np.isfinite(values).all() or np.any(lo <= 0) or np.any(lo > np.minimum(op, close))
            or np.any(hi < np.maximum(op, close)) or np.any(buy < 0) or np.any(buy > quote)):
        raise ValueError("Impossible price or taker amount")
    return pd.DataFrame(dict(open=op, close=close, turnover=quote, buy=buy), index=opens // 60_000_000)


@lru_cache(maxsize=None)
def flow_bars(symbol, period, width):
    pins = json.loads((REPORT / f"spot-{period}-inputs.json").read_text())
    minutes = pd.concat([minute_data(pins[f"{symbol}-{m}"]) for m in MONTHS[period]])
    groups = minutes.groupby(minutes.index // width)
    bars = groups.agg(dict(open="first", close="last", turnover="sum", buy="sum")).where(groups.size().eq(width), axis=0)
    bars.index = (bars.index + 1) * width
    bars = bars.reindex(range(bars.index[0], bars.index[-1] + 1, width))
    bars["imbalance"] = 2 * bars.buy / bars.turnover.where(bars.turnover > 0) - 1
    bars["change"] = bars.close - bars.open
    bars["prior_median"] = bars.turnover.shift().rolling(32).median()
    return bars


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("phase", choices=MONTHS)
    p.add_argument("--symbols", nargs="+", choices=MARKETS, default=list(MARKETS))
    args = p.parse_args()
    fetch_phase(args.phase, args.symbols)
