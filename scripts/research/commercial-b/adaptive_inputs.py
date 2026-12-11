"""Restore only the preregistered forward development prices, settlements and position snapshots."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd

from acquire import HERE, archive, checksum, claim_usage, read_json
from inventory_inputs import restore
from qualify import lock
from spot_flow import restore_spot


def acquire(store):
    frozen=read_json(HERE/"adaptive-lock.json")
    if checksum(HERE/"adaptive-selection.json.gz")!=frozen["selection_sha256"]:
        raise ValueError("Forward prices require the December selection lock")
    old=read_json(HERE/"spot-flow-inputs.json")["later"]
    first,end="2026-02-01T00:00:00Z","2026-09-01T00:00:00Z"
    claim_usage(store,"crypto",first,end,"development","mission-B-adaptive-selection")
    symbols=sorted(r["symbol"] for r in old["rosters"]["2026-02"]["constituents"])
    months=pd.date_range(first,end,freq="MS",inclusive="left").strftime("%Y-%m").tolist()
    output=HERE/"adaptive-inputs.json"
    previous=read_json(output) if output.exists() else old
    pins={(r["symbol"],r["month"],r["kind"]):r for r in previous["archives"]}
    def get(task):
        s,m,k=task
        return restore_spot(s,m,store,pins.get(task)) if k=="spot" else archive(task,store,pins.get(task))
    with ThreadPoolExecutor(max_workers=6) as pool:
        rows=list(pool.map(get,[(s,m,k) for s in symbols for m in months for k in ("klines","fundingRate","spot")]))
    lock(output,dict(start=first,end_exclusive=end,archives=rows,rosters={m:dict(constituents=[dict(symbol=s) for s in symbols]) for m in months}))
    print(sum(r["status"]=="verified" for r in rows),"verified of",len(rows),"monthly inputs",flush=True)
    restore(store,"adaptive")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store",required=True,type=Path)
    acquire(parser.parse_args().store.resolve())
