"""Point-in-time divergence between spot and USD-M aggressive flow on a frozen dated cohort."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
from pathlib import Path
import re
from urllib.error import HTTPError
from zipfile import ZipFile
import platform
import sys

import numpy as np
import pandas as pd

from acquire import HERE, RESEARCH, ROOT, atomic_json, read_json, checksum, claim_usage, materialize, source, archive, screen_prepared
from panel import HOUR, DAY, load_panel, stamp
from strategies import Offer
from subscriber import evaluate
from run import write_gz
from qualify import gap_score, lock
from itertools import combinations

BLOCKS={"first":("2025-05-01","2025-09-01"),"later":("2025-11-01","2026-03-01")}
FOLDS={"discovery":("2025-06-01","2025-09-01"),"selection":("2025-12-01","2026-01-01"),
       "transfer":("2026-01-01","2026-03-01")}
FAMILIES=("spot_absorption","unbacked_perp","spot_breadth","basis_shock","two_venue_momentum")
CONFIGS=[dict(family=f,width=w,target=r,hours=24) for f in FAMILIES for w in (2.5,4.) for r in (.5,1.,2.)]
COLS=["time","open","high","low","close","volume","end","quote","n","buy","buy_quote","ignore"]
def spot_name(s):
    return "PEPEUSDT" if s=="1000PEPEUSDT" else s


def restore_spot(symbol,month,store,pin):
    name=f"{spot_name(symbol)}-1h-{month}.zip"
    url=f"https://data.binance.vision/data/spot/monthly/klines/{spot_name(symbol)}/1h/{name}"
    record=dict(symbol=symbol,month=month,kind="spot",url=url)
    if pin:
        if pin["url"]!=url:
            raise ValueError("Wrong pinned spot identity")
        if pin["status"]=="HTTP 404":
            return pin
        digest=pin["sha256"]
    else:
        try:
            parts=source(url+".CHECKSUM").decode().split()
        except HTTPError as e:
            if e.code==404:
                return dict(record,status="HTTP 404")
            raise
        if len(parts)!=2 or parts[1].lstrip("*")!=name or not re.fullmatch("[a-f0-9]{64}",parts[0]):
            raise ValueError("Bad spot checksum")
        digest=parts[0]
    first=pd.Timestamp(month+"-01")
    row=dict(start=first.strftime("%Y-%m-%dT00:00:00Z"),end_exclusive=(first+pd.offsets.MonthBegin()).strftime("%Y-%m-%dT00:00:00Z"),
             path=None,sha256=digest,urls=[url],hash_unit="archive")
    materialize(row,store,fetch=True)
    return dict(record,status="verified",sha256=digest)


def acquire(store):
    base=read_json(HERE/"inputs.json")
    by_key={(r["symbol"],r["month"],r["kind"]):r for r in base["archives"]}
    symbols=read_json(RESEARCH/"commercial-foundation/dated-universe.json")["selected"][:10]
    output=HERE/"spot-flow-inputs.json"
    pin=read_json(output) if output.exists() else {}
    new={}
    for block,(first,last) in BLOCKS.items():
        start,end=(s+"T00:00:00Z" for s in (first,last))
        claim_usage(store,"crypto",start,end,"development","mission-B-spot-perp")
        months=pd.date_range(first,last,freq="MS",inclusive="left").strftime("%Y-%m").tolist()
        tasks=[(s,m,k) for s in symbols for m in months for k in ("klines","fundingRate","spot")]
        prior={(r["symbol"],r["month"],r["kind"]):r for r in pin.get(block,{}).get("archives",[])}
        def get(t):
            s,m,k=t
            if k=="spot":
                return restore_spot(s,m,store,prior.get(t))
            return archive(t,store,prior.get(t) or by_key.get(t))
        with ThreadPoolExecutor(max_workers=5) as pool:
            rows=list(pool.map(get,tasks))
        new[block]=dict(start=start,end_exclusive=end,archives=rows,rosters={
            m:dict(constituents=[dict(symbol=s) for s in symbols]) for m in months})
    lock(output,new)
    print("Verified",sum(r["status"]=="verified" for b in new.values() for r in b["archives"]),"of",
          sum(len(b["archives"]) for b in new.values()),"paired-source inputs")


def spot_fields(root,tape,rows):
    clock=tape.hours["close"].index
    frames={k:pd.DataFrame(np.nan,index=clock,columns=tape.symbols) for k in ("close","quote","buy_quote")}
    for r in rows:
        if r["kind"]!="spot" or r["status"]!="verified" or stamp(r["month"]+"-01")>=clock[-1]:
            continue
        path=root/"objects"/r["sha256"]
        if checksum(path)!=r["sha256"]:
            raise ValueError("Spot archive changed")
        with ZipFile(path) as z:
            name=r["url"].split("/")[-1][:-4]+".csv"
            if z.namelist()!=[name]:
                raise ValueError("Unexpected spot archive")
            d=pd.read_csv(z.open(name),header=None,names=COLS)
        micro=d.time.iloc[0]>10**14
        factor=1000 if micro else 1
        t=d.time.to_numpy()//factor
        first=pd.Timestamp(r["month"]+"-01",tz="UTC")
        month_end=int((first+pd.offsets.MonthBegin()).timestamp()*1000)
        if not (np.all(d.time==t*factor) and np.all(t%HOUR==0) and np.all(np.diff(t)>0) and
                np.all(t>=int(first.timestamp()*1000)) and np.all(t<month_end) and
                np.all(d.end==(t+HOUR)*factor-1) and np.isfinite(d[["close","quote","buy_quote"]]).all().all() and
                (d.close>0).all() and d.buy_quote.between(0,d.quote+1e-6).all()):
            raise ValueError(f"Invalid spot history {name}")
        for k,target in frames.items():
            v=d[k].to_numpy()
            if k=="close" and r["symbol"]=="1000PEPEUSDT":
                v=v*1000
            target.loc[t+HOUR,r["symbol"]]=np.where(d.quote>0,v,np.nan)
    return frames


def prepare(store,fold):
    block="first" if fold=="discovery" else "later"
    m=read_json(HERE/"spot-flow-inputs.json")[block]
    p=load_panel(store,FOLDS[fold][1],{**m,"archives":[r for r in m["archives"] if r["kind"]!="spot"]})
    return p, flow_streams(p,spot_fields(store,p,m["archives"]))


def flow_streams(p,s):
    b=p.hours
    c,h,l,o,q=(b[k] for k in ("close","high","low","open","quote_volume"))
    atr=(h.combine(c.shift(),np.maximum)-l.combine(c.shift(),np.minimum)).rolling(20).mean()
    spotflow=2*s["buy_quote"].rolling(3).sum()/s["quote"].rolling(3).sum()-1
    perpflow=2*b["taker_buy_quote_volume"].rolling(3).sum()/q.rolling(3).sum()-1
    basis=10000*(c/s["close"]-1)
    dislocation=(basis-basis.shift().rolling(48).median())/basis.shift().rolling(48).std().clip(lower=2.)
    pos=(c-l)/(h-l).replace(0,np.nan)
    prior=s["quote"].groupby(((c.index-1)//DAY+1)*DAY).sum(min_count=24).reindex(c.index,method="ffill")
    eligible=p.observed & (prior>0)
    valid=c.notna().rolling(74).sum().eq(74)&s["close"].notna().rolling(74).sum().eq(74)&eligible
    impulse=(c-c.shift(3))/atr
    spotimpulse=(s["close"]-s["close"].shift(3))/atr
    leaders=spotimpulse.where(eligible).rank(axis=1,pct=True).where((spotimpulse.notna()|~eligible).all(axis=1),axis=0)
    btc=c["BTCUSDT"]/c["BTCUSDT"].shift(24)-1
    regime=np.where(btc.abs()>.015,np.where(btc>0,"up","down"),"range")
    out={}
    for side in (1,-1):
        loc=pos if side==1 else 1-pos
        rank=leaders if side==1 else 1-leaders
        masks={
            "spot_absorption":(side*spotflow>.05)&(side*perpflow<-.02)&(loc>.6),
            "unbacked_perp":(side*perpflow<-.08)&(side*spotflow>0)&(side*impulse<-.6),
            "spot_breadth":(rank>.7)&(side*spotflow>.06)&(side*(spotflow-perpflow)>.04),
            "basis_shock":(side*dislocation<-1.5)&(side*spotflow>.03)&(side*spotimpulse>0),
            "two_venue_momentum":(side*spotflow>.08)&(side*perpflow>.08)&(side*impulse>.8),
        }
        for f,mask in masks.items():
            watch=(mask&valid).fillna(False)
            confirmed=watch.shift(1,fill_value=False)&valid&(side*(c-c.shift())>0)&(loc>.55)
            ii,jj=np.where(confirmed)
            offers=[Offer(int(c.index[i]),c.columns[j],side,float(c.iat[i,j]),float(atr.iat[i,j]),float(loc.iat[i,j]),
                         f,str(regime[i]),int(c.index[i])-HOUR) for i,j in zip(ii,jj)]
            out[f,side]=watch,offers
    return out


def screen(store):
    src=Path(__file__).resolve().parent
    dates=["2025-05-01T00:00:00Z","2025-09-01T00:00:00Z"]
    files=[src/f for f in ("spot_flow.py","panel.py","acquire.py","subscriber.py","strategies.py","qualify.py","run.py")]
    files.extend(src.parent/"foundation"/f for f in ("campaign.py","data.py"))
    adapter="mission-B-paired-spot-perp-flow"
    plan=dict(adapter=adapter,development_utc=dates,candidates=CONFIGS,mechanisms=FAMILIES,
              screen_gates=dict(min_completed=40,expectancy_above_r=0,min_pf=1.5))
    context=dict(adapter=adapter,market="crypto",stage=3,code={str(p.relative_to(ROOT)):checksum(p) for p in files},
                 data={"spot-flow-inputs.json":checksum(HERE/"spot-flow-inputs.json")},development_utc=dates,
                 runtimes=dict(python=platform.python_version(),numpy=np.__version__,pandas=pd.__version__))
    summary=screen_prepared(plan,store,context,dict(store=str(store)),["python",str(Path(__file__).relative_to(ROOT)),"worker"])
    rows=[read_json(store/"runs"/(r["trial"]+".json")) for r in summary["results"]]
    write_gz(HERE/"spot-flow-discovery.json.gz",dict(context=context,plan=summary["plan"],rows=rows))
    reps=[]
    for f in FAMILIES:
        possible=[]
        for row in rows:
            cfg,r=row["candidate"],row["result"]
            if cfg["family"]!=f:
                continue
            months=[x["expectancy_r"] for x in r["arms"]["15"]["costs"]["15"]["months"].values()]
            if r["completed"]>=40 and r["expectancy_r"]>0 and sum(x>0 for x in months)>=2:
                possible.append((-min(months),-r["expectancy_r"],row["trial"],cfg))
        if possible:
            reps.append(min(possible)[3])
    # The fixed two-venue control is the diagnostic if every entry family fails.
    lock(HERE/"spot-flow-nominees.json",dict(qualified=reps,comparator=dict(family="two_venue_momentum",width=4.,target=1.,hours=24),
         discovery_sha256=checksum(HERE/"spot-flow-discovery.json.gz")))
    print("Discovery representatives",reps)


def chronology(store,fold):
    nominees=read_json(HERE/"spot-flow-nominees.json")
    if checksum(HERE/"spot-flow-discovery.json.gz")!=nominees["discovery_sha256"]:
        raise ValueError("Changed spot-flow discovery receipt")
    if fold=="selection":
        reps=nominees["qualified"] or [nominees["comparator"]]
        portfolios=[v for size in range(1,min(3,len(reps))+1) for v in combinations(reps,size)]
    else:
        chosen=read_json(HERE/"spot-flow-transfer-lock.json")
        if checksum(HERE/"spot-flow-selection.json.gz")!=chosen["selection_sha256"]:
            raise ValueError("Changed December selection")
        portfolios=[chosen["configs"]]
    tape,streams=prepare(store,fold)
    book=[]
    for cfgs in portfolios:
        r,ledger=evaluate(tape,streams,cfgs,fold,ledger=True,interval=FOLDS[fold])
        book.append(dict(result=r,ledger=ledger))
    book.sort(key=lambda x:(x["result"]["expectancy_r"]<=0,gap_score(x["result"]),-x["result"]["expectancy_r"],
                            json.dumps(x["result"]["configs"],sort_keys=True)))
    write_gz(HERE/f"spot-flow-{fold}.json.gz",book)
    r=book[0]["result"]
    if fold=="selection":
        lock(HERE/"spot-flow-transfer-lock.json",dict(configs=r["configs"],eligible_discovery=bool(nominees["qualified"]),
             selection_sha256=checksum(HERE/"spot-flow-selection.json.gz"),nominees_sha256=checksum(HERE/"spot-flow-nominees.json")))
    print(fold,r["configs"],{k:r[k] for k in ("publishable","completed","win_rate","profit_factor","expectancy_r","modeled_per_nairobi_day")})


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage",choices=["acquire","discovery","worker","selection","transfer"])
    parser.add_argument("--store",type=Path)
    args=parser.parse_args()
    if args.stage=="worker":
        tape=streams=None
        for line in sys.stdin:
            packet=json.loads(line)
            if tape is None:
                tape,streams=prepare(Path(packet["store"]),"discovery")
            r,_=evaluate(tape,streams,[packet["candidate"]],"discovery",interval=FOLDS["discovery"])
            print(json.dumps(r,allow_nan=False),flush=True)
    elif args.store is None:
        parser.error("--store required")
    elif args.stage=="acquire":
        acquire(args.store.resolve())
    elif args.stage=="discovery":
        screen(args.store.resolve())
    else:
        chronology(args.store.resolve(),args.stage)
