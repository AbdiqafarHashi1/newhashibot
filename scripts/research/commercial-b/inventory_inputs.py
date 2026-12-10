"""Restore the explicitly registered exchange position snapshots in the pinned development folds."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
import re
from urllib.error import HTTPError

import pandas as pd

from acquire import HERE, claim_usage, materialize, read_json, source
from qualify import lock

PERIODS = {"first": ("2025-05-29","2025-09-01"), "later": ("2025-11-28","2026-03-01"),
           "adaptive": ("2026-02-24","2026-09-01"), "profit": ("2026-08-24","2026-11-01")}


def restore(store, block):
    if block == "profit":
        from profit_first import locked
        locked()
    if block == "adaptive" and not (HERE / "adaptive-lock.json").exists():
        raise ValueError("Forward inventory requires the frozen adaptive selection")
    if block == "later":
        pin = HERE / "inventory-nominees.json"
        if not pin.exists() or not read_json(pin)["candidates"]:
            raise ValueError("Later inventory requires a frozen eligible discovery candidate")
    first, until = PERIODS[block]
    claim_usage(store,"crypto",first+"T00:00:00Z",until+"T00:00:00Z","development","mission-B-position-inventory")
    base = read_json(HERE / f"{block}-inputs.json") if block in ("adaptive","profit") else read_json(HERE / "spot-flow-inputs.json")[block]
    symbols = sorted({r["symbol"] for r in base["archives"]})
    target = HERE / f"inventory-{block}-inputs.json"
    pins = {(r["symbol"],r["date"]):r for r in read_json(target)} if target.exists() else {}
    if block=="adaptive" and not target.exists():
        pins.update({(r["symbol"],r["date"]):r for r in read_json(HERE/"inventory-later-inputs.json")})
    if block=="profit" and not target.exists():
        pins.update({(r["symbol"],r["date"]):r for r in read_json(HERE/"inventory-adaptive-inputs.json")})
    dates = pd.date_range(first,until,inclusive="left",freq="D")
    def get(item):
        symbol, date = item
        day = date.date().isoformat()
        name = f"{symbol}-metrics-{day}.zip"
        url = f"https://data.binance.vision/data/futures/um/daily/metrics/{symbol}/{name}"
        record = dict(symbol=symbol,date=day,url=url)
        prior = pins.get((symbol,day))
        if prior:
            if prior["url"] != url:
                raise ValueError("Pinned inventory identity differs")
            if prior["status"] == "HTTP 404":
                return prior
            digest = prior["sha256"]
        else:
            try:
                parts = source(url + ".CHECKSUM").decode().split()
            except HTTPError as exc:
                if exc.code == 404:
                    return dict(record,status="HTTP 404")
                raise
            if len(parts)!=2 or parts[1].lstrip("*")!=name or not re.fullmatch("[0-9a-f]{64}", parts[0]):
                raise ValueError(f"Invalid checksum for {name}")
            digest = parts[0]
        end = (date.date()+timedelta(days=1)).isoformat()
        materialize(dict(path=None,sha256=digest,hash_unit="archive",urls=[url],start=day+"T00:00:00Z",
                         end_exclusive=end+"T00:00:00Z"),store,fetch=True)
        return dict(record,status="verified",sha256=digest)
    jobs = [(s,d) for s in symbols for d in dates]
    with ThreadPoolExecutor(max_workers=10) as pool:
        records=list(pool.map(get,jobs))
    lock(target,records)
    print(block,sum(r["status"]=="verified" for r in records),"verified of",len(records),flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("block",choices=PERIODS)
    parser.add_argument("--store",required=True,type=Path)
    args=parser.parse_args()
    restore(args.store.resolve(),args.block)
