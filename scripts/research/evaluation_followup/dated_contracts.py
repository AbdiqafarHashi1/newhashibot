"""Read exchange-pinned dated contracts and bounded older perpetual bars."""
import argparse
import calendar
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import re
from urllib.error import HTTPError
from zipfile import ZipFile

import pandas as pd

from standalone_data import OUTPUT, PERIODS, STORE, interval
from data import atomic_json, checksum, claim_usage, development_only, materialize, month_bounds, read_json
from position_data import request

DAY=86400
HOUR=3600
Q=900


def archive_job(job):
    s,kind,step,month=job
    a,b=month_bounds(month)
    development_only(a,b)
    suffix=f"{step}/" if step else ""
    name=f"{s}-{step or kind}-{month}.zip"
    url=f"https://data.binance.vision/data/futures/um/monthly/{kind}/{s}/{suffix}{name}"
    try:
        line=request(url+".CHECKSUM").decode().split()
    except HTTPError as err:
        if err.code!=404:
            raise
        return dict(instrument=s,kind=kind,step=step,month=month,start=a,end_exclusive=b,url=url,status="missing")
    if len(line)!=2 or line[1].lstrip("*")!=name or not re.fullmatch("[0-9a-f]{64}",line[0]):
        raise ValueError("Invalid exchange checksum for "+name)
    obj=dict(instrument=s,kind=kind,step=step,month=month,venue="Binance",data_type=kind,start=a,end_exclusive=b,
             path=None,hash_unit="archive",sha256=line[0],urls=[url],status="observed")
    materialize(obj,STORE,fetch=True)
    return obj


def frame(obj):
    p=STORE/"objects"/obj["sha256"]
    if not p.exists():
        materialize(obj,STORE,fetch=True)
    if checksum(p)!=obj["sha256"]:
        raise ValueError("Archive no longer matches registered source")
    with ZipFile(p) as z, z.open(z.namelist()[0]) as f:
        df=pd.read_csv(f,header=None)
    keep=df.iloc[:,0].astype(str).str.fullmatch(r"[0-9]+")
    if not keep.all() and keep.tolist()!=[False]+[True]*(len(keep)-1):
        raise ValueError("Malformed archive row")
    df=df[keep].astype(float)
    if obj["kind"]=="fundingRate":
        df=df.iloc[:,:3].copy()
        df.columns=["at","interval_h","rate"]
        # Old settlement timestamps can be a few milliseconds after the whole hour.
        df["at"]=(df["at"]/3600000).round().astype("int64")*HOUR
    else:
        df=df.iloc[:,[0,1,2,3,4,5,7]].copy()
        df.columns=["at","o","h","l","c","v","quote"]
        df["at"]=df["at"].astype("int64")//1000
        step=Q if obj["step"]=="15m" else HOUR
        if not ((df["at"]%step==0)&(df.l>0)&(df.l<=df[["o","c"]].min(axis=1))&
                (df.h>=df[["o","c"]].max(axis=1))&(df.v>=0)&(df.quote>=0)).all():
            raise ValueError("Invalid market bar in "+obj["urls"][0])
    if not df["at"].is_monotonic_increasing or df["at"].duplicated().any():
        raise ValueError("Nonmonotone exchange clock")
    return df.set_index("at")


def contracts(at):
    year=datetime.fromtimestamp(at,timezone.utc).year
    for y in (year,year+1):
        for month in (3,6,9,12):
            days=calendar.monthrange(y,month)[1]
            last=datetime(y,month,days,8,tzinfo=timezone.utc)
            expiry=int(last.timestamp())-(last.weekday()-4)%7*DAY
            if 14*DAY<=expiry-at<=90*DAY:
                return expiry
    return None


def mondays(start,end):
    return [int(t.timestamp()) for t in pd.date_range(pd.Timestamp(start,unit="s",tz="UTC"),
            pd.Timestamp(end,unit="s",tz="UTC"),freq="W-MON",inclusive="left")]


def inputs(window):
    target=OUTPUT/f"carry-{window}-inputs.json"
    if target.exists():
        return read_json(target)
    _,a,b=interval(window)
    start,end=int(a.timestamp()),int(b.timestamp())
    jobs=set()
    symbols=("BTCUSDT","ETHUSDT") if window=="train" else sorted({s for v in read_json(OUTPUT/"carry-freeze.json")["transfer"].values() for s in v})
    for t in mondays(start,end):
        expiry=contracts(t)
        if expiry is None:
            continue
        code=datetime.fromtimestamp(expiry,timezone.utc).strftime("%y%m%d")
        first=pd.Timestamp(t-HOUR,unit="s",tz="UTC").replace(day=1,hour=0)
        last=pd.Timestamp(min(expiry,end)-1,unit="s",tz="UTC")
        for month in pd.date_range(first,last,freq="MS"):
            for symbol in symbols:
                for kind in ("klines","markPriceKlines"):
                    jobs.add((symbol+"_"+code,kind,"15m",month.strftime("%Y-%m")))
    first=min((month_bounds(r[-1])[0] for r in jobs),default=a.isoformat())
    claim_usage(STORE,"crypto",first,b.isoformat(),"development","evaluation-dated-crypto-carry")
    with ThreadPoolExecutor(8) as pool:
        objects=list(pool.map(archive_job,sorted(jobs)))
    meta=dict(start=start,end=end,symbols=list(symbols),objects=objects)
    atomic_json(target,meta)
    return meta


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--window",choices=PERIODS,required=True)
    m=inputs(p.parse_args().window)
    print(len(m["objects"]),"registered dated-contract archives,",sum(r["status"]=="observed" for r in m["objects"]),"available")
