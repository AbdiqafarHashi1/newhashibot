"""Event-conditioned OI ablation, with prior-only five-minute exchange snapshots."""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
import re
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

import numpy as np
import pandas as pd
from inputs import EVIDENCE, STORE, atomic_json, claim_usage
from screen import outcomes, metrics
from signals import Features, TRAIN, H, archived
from data import checksum, read_json
import third

WINDOWS=[(TRAIN[0],1751328000),(1751328000+72*H,TRAIN[1])]
RULES=("all_observed","contraction","expansion","contraction_rebuild")


def fetch(item):
    sym,date=item
    d=pd.Timestamp(date,tz="UTC")
    claim_usage(STORE,"crypto",d.isoformat(),(d+pd.Timedelta(days=1)).isoformat(),"development","mission-A-oi")
    name=f"{sym}-metrics-{date}.zip"; dest=STORE/"positioning"/name
    url=f"https://data.binance.vision/data/futures/um/daily/metrics/{sym}/{name}"
    sidecar=dest.with_suffix(".sha256")
    if not sidecar.exists():
        try:
            with urlopen(url+".CHECKSUM",timeout=40) as resp:
                pin=resp.read().decode().split()[0]
        except HTTPError as err:
            if err.code==404:
                return item,None,dict(source=url,disposition="archive unavailable")
            raise
        if not re.fullmatch(r"[a-f0-9]{64}",pin):
            raise ValueError("Bad OI archive checksum")
        sidecar.write_text(pin)
    pin=sidecar.read_text()
    if not dest.exists():
        with urlopen(url,timeout=40) as resp:
            blob=resp.read()
        if hashlib.sha256(blob).hexdigest()!=pin:raise ValueError("OI download mismatch")
        dest.write_bytes(blob)
    if checksum(dest)!=pin:raise ValueError("OI cache mismatch")
    df=archived(dest)
    if set(df.symbol)!={sym}:raise ValueError("OI symbol mismatch")
    t=pd.to_datetime(df.create_time,utc=True).astype("datetime64[s, UTC]").astype("int64")
    series=pd.Series(pd.to_numeric(df.sum_open_interest).values,index=t).sort_index()
    if series.index.has_duplicates:raise ValueError("Ambiguous OI snapshot")
    return item,series,dict(source=url,sha256=pin,start=d.isoformat(),exclusive_end=(d+pd.Timedelta(days=1)).isoformat())


def main():
    (STORE/"positioning").mkdir(parents=True,exist_ok=True)
    third.install()
    ft=Features(TRAIN[1])
    config=next(c for c in read_json(EVIDENCE/"internal-freeze.json")["candidates"] if c["id"]=="idiosyncratic_exhaustion.0.runner")
    p=ft.directions(config["family"],config["tier"])
    i,j,_,_=ft.events(config,*TRAIN)
    jobs=set()
    for k,col in zip(i,j):
        for delta in (600,3*H+600,24*H+600):
            day=pd.Timestamp(int(ft.clock[k]-delta),unit="s",tz="UTC").date().isoformat()
            jobs.add((ft.symbols[col],day))
    daily=defaultdict(list); refs=[]
    with ThreadPoolExecutor(8) as pool:
        for (sym,_),series,meta in pool.map(fetch,sorted(jobs)):
            refs.append(meta)
            if series is not None:daily[sym].append(series)
    archive={s:pd.concat(v).sort_index() for s,v in daily.items()}
    masks={rule:pd.DataFrame(False,index=p.index,columns=p.columns) for rule in RULES}
    unavailable=[]
    for k,col in zip(i,j):
        at=int(ft.clock[k]);s=ft.symbols[col];values=archive.get(s)
        times=[at-600,at-3*H-600,at-24*H-600]
        # A ten-minute publication lag and exact observation clocks. No backfill from later prints.
        v=[values.get(t,np.nan) if values is not None else np.nan for t in times]
        if not np.all(np.isfinite(v)) or min(v)<=0:
            unavailable.append([at,s]);continue
        short,long=np.log(v[0]/v[1]),np.log(v[0]/v[2])
        selected=dict(all_observed=True,contraction=long<-.01,expansion=long>.01,
                      contraction_rebuild=long<-.01 and short>0)
        for rule,gated in selected.items():
            masks[rule].iat[k-1,col]=gated
    results={}
    for rule in RULES:
        ft.directions=lambda family,tier:p.where(masks[rule],0)
        half=[];adverse=[]
        for a,b in WINDOWS:
            frame,_=outcomes(ft,config,a,b);half.append(frame)
            frame,_=outcomes(ft,config,a,b,True);adverse.append(frame)
        results[rule]=dict(halves=[metrics(f) for f in half],total=metrics(pd.concat(half)),
                           adverse=metrics(pd.concat(adverse)))
    atomic_json(EVIDENCE/"positioning.json",dict(rule=config,raw=len(i),unavailable=unavailable,results=results,
                use="A, crypto, previously used dates, OI first Mission A retrieval; conditional on frozen entry",
                forward_horizon_hours=72,lag_seconds=600,lookbacks_hours=[3,24],sources=refs,
                versions=dict(python_module=checksum(Path(__file__)),pandas=pd.__version__,numpy=np.__version__)))
    print([(k,v["total"]["completed"],round(v["total"]["net_r"],2),round(v["adverse"]["net_r"],2)) for k,v in results.items()])


if __name__=="__main__":
    main()

