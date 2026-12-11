"""Restore the exchange's historical hourly premium-index series under the B declaration."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
import pandas as pd

from acquire import HERE, MONTHS, archive, atomic_json, read_json, START, END, claim_usage
from panel import HOUR, read_archive, stamp


def restore(store):
    claim_usage(store,"crypto",START,END,"development","mission-B-premium")
    base = read_json(HERE/"inputs.json")
    target = HERE/"premium-inputs.json"
    prior = read_json(target) if target.exists() else []
    by_key = {(r["symbol"],r["month"]):r for r in prior}
    tasks = [(r["symbol"],r["month"],"premiumIndexKlines") for r in base["archives"] if r["kind"]=="klines"]
    with ThreadPoolExecutor(max_workers=6) as pool:
        rows = list(pool.map(lambda t:archive(t,store,by_key.get(t[:2])),tasks))
    if prior and prior != rows:
        raise ValueError("Premium manifest changed")
    if not prior:
        atomic_json(target,rows)
    print(sum(r["status"]=="verified" for r in rows),"verified hourly premium objects of",len(rows))


def series(store,tape):
    clock = tape.hours["close"].index
    result = pd.DataFrame(np.nan,index=clock,columns=tape.symbols)
    for r in read_json(HERE/"premium-inputs.json"):
        first = stamp(r["month"]+"-01")
        if r["status"]!="verified" or first>=clock[-1]:
            continue
        frame = read_archive(store,r)
        t = frame.open_time.to_numpy()
        last = int((pd.Timestamp(first,unit="ms")+pd.offsets.MonthBegin()).timestamp()*1000)
        if not (np.all(np.diff(t)>0) and np.all((t>=first)&(t<last)&(t%HOUR==0)) and
                np.all(frame.close_time==t+HOUR-1) and np.isfinite(frame.close).all()):
            raise ValueError(f"Invalid premium observations: {r['url']}")
        result.loc[t+HOUR,r["symbol"]]=frame.close.to_numpy()
    return result


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--store",required=True,type=Path)
    restore(p.parse_args().store)
