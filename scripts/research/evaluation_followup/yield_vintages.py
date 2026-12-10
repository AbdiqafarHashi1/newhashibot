"""Recover exactly the two US Treasury yield series visible in each Monday ALFRED edition."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date, timedelta
import hashlib
import io
import math
from urllib.parse import urlencode

import pandas as pd

from standalone_data import OUTPUT, PERIODS, STORE, interval
from data import claim_usage
from evaluation_replay import packed
from position_data import publish, request

SERIES=("DFII10","DGS10")


def parse(raw, series, vintage, start, end):
    reader=csv.reader(io.StringIO(raw.decode("utf-8-sig")))
    if next(reader)!=["observation_date",series+"_"+vintage.strftime("%Y%m%d")]:
        raise ValueError("ALFRED series or vintage mismatch")
    obs={}
    previous=None
    for d,value in reader:
        day=date.fromisoformat(d)
        if not start<=day<=end or previous is not None and day<=previous:
            raise ValueError("ALFRED observation is outside the requested ordered window")
        previous=day
        if value not in ("","."):
            number=float(value)
            if not math.isfinite(number):
                raise ValueError("Invalid yield")
            obs[d]=number
    return obs


def one(t):
    stamp=t.date()
    vintage=stamp-timedelta(days=1)
    end=stamp-timedelta(days=4)
    start=end-timedelta(days=120)
    observations={}
    sources={}
    for series in SERIES:
        args=dict(id=series,cosd=start.isoformat(),coed=end.isoformat(),vintage_date=vintage.isoformat())
        url="https://alfred.stlouisfed.org/graph/alfredgraph.csv?"+urlencode(args)
        path=STORE/"yield-vintages"/f"{series}-{vintage}.csv"
        raw=path.read_bytes() if path.exists() else request(url)
        observations[series]=parse(raw,series,vintage,start,end)
        if not path.exists():
            publish(path,raw)
        sources[series]=dict(url=url,sha256=hashlib.sha256(raw).hexdigest())
    dates=sorted(set(observations[SERIES[0]])&set(observations[SERIES[1]]))
    return dict(at=int(t.timestamp()),vintage=vintage.isoformat(),sources=sources,
                rows=[[d,observations["DFII10"][d],observations["DGS10"][d]] for d in dates])


def window_data(window):
    _,start,end=interval(window)
    claim_usage(STORE,"all",(start-timedelta(days=125)).isoformat(),end.isoformat(),"development","evaluation-H15-vintages")
    (STORE/"yield-vintages").mkdir(exist_ok=True)
    dates=[t+pd.Timedelta(hours=12) for t in pd.date_range(start,end,freq="W-TUE",inclusive="left")
           if t+pd.Timedelta(days=7,hours=12)<end]
    with ThreadPoolExecutor(5) as pool:
        decisions=list(pool.map(one,dates))
    packed(OUTPUT/f"{window}-yields.json.gz",dict(series=SERIES,decisions=decisions))
    print(window,len(decisions),"Tuesday decisions from",2*len(decisions),"single-series ALFRED editions",flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=PERIODS,required=True)
    window_data(parser.parse_args().window)
