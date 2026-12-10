"""Build an observable activity clock from exchange-reported minute turnover and taker buys."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from zipfile import ZipFile

import numpy as np
import pandas as pd

from standalone_data import OUTPUT, PERIODS, Q, STORE, interval
from dated_contracts import archive_job
from data import atomic_json, checksum, claim_usage, materialize, read_json
from standalone import DAY


def inputs(window):
    path=OUTPUT/f"volume-{window}-inputs.json"
    if path.exists():
        return read_json(path)
    warm,_,end=interval(window)
    symbols=("BTCUSDT","ETHUSDT","SOLUSDT") if window=="train" else read_json(OUTPUT/"clocks-freeze.json")["transfer"]["flow-range"]
    claim_usage(STORE,"crypto",warm.isoformat(),end.isoformat(),"development","evaluation-volume-clock")
    jobs=[(s,"klines","1m",m.strftime("%Y-%m")) for s in symbols for m in pd.date_range(warm,end,freq="MS",inclusive="left")]
    with ThreadPoolExecutor(6) as pool:
        objects=list(pool.map(archive_job,jobs))
    if any(r["status"]!="observed" for r in objects):
        raise ValueError("Unavailable one-minute exchange archive")
    atomic_json(path,objects)
    return objects


def minutes(objects,symbol):
    frames=[]
    for r in objects:
        if r["instrument"]!=symbol:
            continue
        path=STORE/"objects"/r["sha256"]
        if not path.exists():
            materialize(r,STORE,fetch=True)
        if checksum(path)!=r["sha256"]:
            raise ValueError("Minute archive differs from exchange")
        with ZipFile(path) as z, z.open(z.namelist()[0]) as f:
            data=pd.read_csv(f,header=None,usecols=[0,2,3,4,7,10])
        data.columns=["at","h","l","c","dollars","buy"]
        keep=data["at"].astype(str).str.fullmatch(r"[0-9]+")
        if not keep.all() and keep.tolist()!=[False]+[True]*(len(keep)-1):
            raise ValueError("Malformed minute clock")
        frames.append(data[keep].astype(float))
    data=pd.concat(frames,ignore_index=True)
    data["at"]=data["at"].astype("int64")//1000
    if not (data["at"].diff().iloc[1:]==60).all() or not ((data.buy>=0)&(data.buy<=data.dollars+1e-6)&
            (data.l>0)&(data.l<=data.c)&(data.h>=data.c)).all():
        raise ValueError("Incomplete minute history or invalid exchange turnover")
    return data.set_index("at")


def buckets(data):
    days=data.groupby(data.index//DAY*DAY)
    daily=days.dollars.sum()
    target=(daily.where(days.size()==1440).rolling(20).median()/48).shift()
    rows=[]
    for day,part in days:
        if not np.isfinite(target[day]) or target[day]<=0:
            continue
        volume=buy=0.
        low,high=float("inf"),0.
        for bar in part.itertuples():
            volume+=bar.dollars
            buy+=bar.buy
            low,high=min(low,bar.l),max(high,bar.h)
            if volume>=target[day]:
                rows.append(dict(known=int(bar.Index)+60,low=low,high=high,dollars=volume,buy=buy,
                                 imbalance=2*buy/volume-1,target=float(target[day])))
                volume=buy=0.
                low,high=float("inf"),0.
    return pd.DataFrame(rows)


def breakout(data):
    f=buckets(data)
    s=pd.Series(f.imbalance.abs().rolling(12).mean().to_numpy(),index=pd.to_datetime(f.known,unit="s",utc=True))
    cut=s.rolling("20D",closed="left").quantile(.9)
    above=s>cut
    first=s.first_valid_index()
    triggers=above & ~above.shift(fill_value=False) & (s.index>=first+pd.Timedelta(days=7))
    clock=data.index.to_numpy()
    closes=data.c.to_numpy()
    locked=0
    events=[]
    armed=[]
    for i in np.flatnonzero(triggers):
        t=int(f.known.iloc[i])
        if t<locked:
            continue
        group=f.iloc[i-3:i+1]
        high,low=float(group.high.max()),float(group.low.min())
        record=dict(armed=t,high=high,low=low,reading=float(s.iloc[i]),threshold=float(cut.iloc[i]),
                    buckets=group.to_dict("records"),confirmed=None)
        armed.append(record)
        locked=t+90*60
        for j in range(int(np.searchsorted(clock,t)),int(np.searchsorted(clock,locked))):
            px=closes[j]
            if low<=px<=high:
                continue
            side=1 if px>high else -1
            confirmed=int(clock[j])+60
            locked=confirmed
            at=(confirmed+Q-1)//Q*Q
            record["confirmed"]=confirmed
            events.append(dict(at=at,armed=t,confirmed=confirmed,side=side,stop=low if side==1 else high,
                               reward=2.5,end=at+12*3600))
            break
    return events,armed,len(f)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=PERIODS,required=True)
    print(len(inputs(parser.parse_args().window)),"minute source archives")
