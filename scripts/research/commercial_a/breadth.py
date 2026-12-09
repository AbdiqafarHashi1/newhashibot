"""Dated broad-panel transfer of the frozen entry, with daily prior-turnover reconstitution."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
import gzip
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError
from urllib.request import urlopen

import numpy as np
import pandas as pd
from inputs import EVIDENCE, STORE, atomic_json, claim_usage
from data import checksum, month_bounds, read_json
from universe import rank
from screen import metrics, outcomes
from signals import H, archived
from transfer import NAME, ShockPanel

SCOPE=[("2025-05-25","2025-06-01"),("2025-08-24","2025-09-01"),("2025-10-26","2025-11-01")]
CACHE=STORE/"broad"
BASE="https://data.binance.vision/data/futures/um/monthly/"
STABLE={"USDT","USDC","DAI","USDE","USDS","USDD","FDUSD","USD1","PYUSD","BUSD","TUSD"}
PINNED={}


def history(day):
    url="https://coinmarketcap.com/historical/"+day.replace("-","")+"/"
    path=CACHE/(day+".html")
    if not path.exists():
        with urlopen(url,timeout=40) as resp:
            blob=resp.read()
        path.write_bytes(gzip.decompress(blob) if blob[:2]==b"\x1f\x8b" else blob)
    match=re.search(r'__NEXT_DATA__"[^>]*>(.*?)</script',path.read_text(),re.S)
    payload=json.loads(match[1])["props"]
    if payload["pageProps"]["dateWithHyphens"]!=day:
        raise ValueError("Historical constituent date changed")
    raw=json.loads(payload["initialState"])["cryptocurrency"]["listingHistorical"]["data"]
    roster=sorted((r for r in raw if 1<=r["cmcRank"]<=35),key=lambda r:r["cmcRank"])
    if [r["cmcRank"] for r in roster]!=list(range(1,36)):
        raise ValueError("Incomplete historical membership")
    return url,checksum(path),[dict(rank=r["cmcRank"],ticker=r["symbol"].upper(),id=r["id"]) for r in roster]


def get(job):
    kind,symbol,month=job
    suffix="fundingRate" if kind=="fundingRate" else "1h"
    name=f"{symbol}-{suffix}-{month}.zip"
    path=CACHE/kind/name
    url=BASE+kind+"/"+symbol+"/"+("" if kind=="fundingRate" else "1h/")+name
    if (kind,symbol,month) in PINNED:
        path=STORE/"archives"/kind/name
        expected=PINNED[kind,symbol,month]
    else:
        marker=path.with_suffix(".missing")
        if marker.exists():
            return job,None,dict(url=url,disposition="absent when retrieved (404)")
        sidecar=path.with_suffix(".sha256")
        for attempt in range(3):
            try:
                if not sidecar.exists():
                    with urlopen(url+".CHECKSUM",timeout=30) as resp:
                        expected=resp.read().decode().split()[0]
                    if not re.fullmatch(r"[0-9a-f]{64}",expected):
                        raise ValueError("Invalid exchange digest")
                    sidecar.write_text(expected)
                expected=sidecar.read_text()
                if not path.exists():
                    with urlopen(url,timeout=40) as resp:
                        body=resp.read()
                    if sha256(body).hexdigest()!=expected:
                        raise ValueError("Downloaded archive mismatch")
                    path.write_bytes(body)
                break
            except HTTPError as exc:
                if exc.code==404:
                    marker.touch()
                    return job,None,dict(url=url,disposition="absent when retrieved (404)")
                if attempt==2:raise
            except OSError:
                if attempt==2:raise
            time.sleep(1+attempt)
    if checksum(path)!=expected:
        raise ValueError("Stale broader-panel archive")
    return job,path,dict(url=url,sha256=expected,start=month_bounds(month)[0],end_exclusive=month_bounds(month)[1])


def batch(jobs,manifest):
    data={}
    with ThreadPoolExecutor(8) as pool:
        for job,path,rec in pool.map(get,sorted(set(jobs))):
            manifest[rec["url"]]=rec
            if path is not None:
                df=archived(path)
                t=df.iloc[:,0].astype("int64")//1000
                if job[0]=="fundingRate":
                    t=((df.iloc[:,0]/(H*1000)).round()*H).astype("int64")
                elif (df.iloc[:,6].astype("int64")!=df.iloc[:,0]+3600000-1).any():
                    raise ValueError("Unexpected bar close time")
                df.index=t
                if not df.index.is_unique or not df.index.is_monotonic_increasing:
                    raise ValueError("Invalid historical clock")
                data[job]=df
    return data


def study(day,effective,manifest):
    date=pd.Timestamp(effective,tz="UTC")
    previous=(date-pd.Timedelta(days=1)).strftime("%Y-%m")
    month=date.strftime("%Y-%m")
    a,b=month_bounds(previous)[0],month_bounds(month)[1]
    claim_usage(STORE,"crypto",a,b,"development","mission-A-dated-panel")
    source,source_hash,roster=history(day)
    for r in roster:
        t=r["ticker"]
        r["contract"]=None if t in STABLE else {"SHIB":"1000SHIB","PEPE":"1000PEPE"}.get(t,t)+"USDT"
    symbols=sorted({r["contract"] for r in roster if r["contract"]})
    raw=batch([("klines",s,m) for s in symbols for m in (previous,month)],manifest)
    start=int(date.timestamp())
    stop=start+7*86400
    clock=np.arange(start-12*86400,stop+4*86400,H)
    index=pd.Index(clock)
    f={k:pd.DataFrame(index=index,columns=symbols,dtype=float) for k in ("open","close","high","low","turnover","rate","mark")}
    for (_,s,m),df in raw.items():
        times=index.intersection(df.index)
        for k,col in [("open",1),("high",2),("low",3),("close",4),("turnover",7)]:
            f[k].loc[times,s]=df.loc[times].iloc[:,col].values
    membership={}; selected=pd.DataFrame(False,index=index,columns=symbols)
    for t in range(start,stop,86400):
        dayvol=f["turnover"].loc[t-86400:t-H]
        eligible=dayvol.columns[dayvol.count()==24]
        states=[dict(symbol=s,known_at=t*1000,effective_at=(t-86400)*1000,status="listed") for s in eligible]
        vols=[dict(symbol=s,known_at=t*1000,open=(t-86400)*1000,end=t*1000,quote_volume_usdt=float(dayvol[s].sum())) for s in eligible]
        ranks=rank(t*1000,states,vols,25)
        membership[t]=dict(selected=ranks["selected"],eligible=len(eligible),prior_turnover=ranks["observed_turnover_usdt"],
                           unverified=sorted(set(symbols)-set(eligible)))
        selected.loc[t:t+86400-H,ranks["selected"]]=True
    # Use only symbols currently ranked for entry; market shock median uses names with known membership at confirmation.
    # The specialist differs from the ten-name benchmark in this deliberately disclosed breadth measure.
    spec=next(c for c in read_json(EVIDENCE/"internal-freeze.json")["candidates"] if c["id"]==NAME)
    ft=ShockPanel(clock,symbols,f)
    z=ft.z.shift(2);d=-np.sign(z)
    rr=np.log(f["close"]/f["close"].shift(2))/ft.vol
    universe=selected.shift(-1,fill_value=False)
    market=z.where(universe).median(axis=1)
    directions=d.where((z.abs()>2)&(ft.rz.shift(2).abs()>1.5)&(d*rr>.6)&(d*ft.rz>.3)&
                       np.broadcast_to((market.abs()<1).values[:,None],z.shape)&universe,0)
    ft.directions=lambda family,tier:directions
    i,j,side,width=ft.events(spec,start,stop)
    touched=sorted({symbols[col] for col in j})
    # Spend mark/funding downloads only where entries actually exist.
    extra=batch([(k,s,month) for s in touched for k in ("markPriceKlines","fundingRate")],manifest)
    for (kind,s,_),df in extra.items():
        times=index.intersection(df.index);key="rate" if kind=="fundingRate" else "mark"
        f[key].loc[times,s]=df.loc[times].iloc[:,2 if key=="rate" else 1].values
    missing=[]
    for e,col in zip(i,j):
        s=symbols[col]; horizon=clock[e:e+spec["hours"]+2]
        # Verify settlement spacing using the actual declared interval of each row.
        fund=extra.get(("fundingRate",s,month))
        r=fund.loc[max(start,horizon[0]-86400):horizon[-1]+86400] if fund is not None else None
        healthy=(r is not None and len(r)>1 and r.index[0]<=horizon[0] and r.index[-1]>=horizon[-1]
                 and np.all(np.diff(r.index)==r.iloc[1:,1].to_numpy()*H))
        if not healthy or f["close"].loc[horizon,s].isna().any() or f["mark"].loc[horizon,s].isna().any():
            directions.iloc[e-1,col]=0
            missing.append([int(clock[e]),s])
    # Directions have been masked to the seven-day admission interval. Allow all labels to mature.
    known_end=stop+(spec["hours"]+2)*H
    base,_=outcomes(ft,spec,start,known_end)
    adverse,_=outcomes(ft,spec,start,known_end,stress=True)
    return dict(as_of=effective,exclusive_entry_end=pd.Timestamp(stop,unit="s",tz="UTC").isoformat(),constituent_date=day,
                source=source,source_sha256=source_hash,roster=roster,daily=membership,raw=len(i),missing_forward=missing,
                events=[[int(clock[e]),symbols[col],int(s),float(w)] for e,col,s,w in zip(i,j,side,width)],
                base=metrics(base),adverse=metrics(adverse),trades=base.to_dict("records"))


def main():
    for k in ("klines","fundingRate","markPriceKlines"):
        (CACHE/k).mkdir(parents=True,exist_ok=True)
    for r in read_json(EVIDENCE/"inputs.json")["objects"]:
        if "/monthly/" in r["urls"][0]:
            PINNED[r["data_type"],r["instrument"],r["start"][:7]]=r["sha256"]
    manifest={};results=[]
    for day,effective in SCOPE:
        results.append(study(day,effective,manifest))
        atomic_json(EVIDENCE/"dated-transfer.json",dict(owner="A",market="Binance USD-M research only",
            use="previously used dates, supplementary cross-sectional development",
            warmup_hours=288,max_label_hours=73,source_archives=list(manifest.values()),results=results))
        s=results[-1];print(effective,s["raw"],s["base"]["net_r"],s["adverse"]["net_r"],flush=True)


if __name__=="__main__":
    main()

