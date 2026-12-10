"""Walk forward on five-minute open interest and account crowding with lagged availability."""
import argparse
from itertools import combinations
import json
from pathlib import Path
import platform
import sys

import numpy as np
import pandas as pd

from acquire import HERE, ROOT, checksum, read_json, screen_prepared
from panel import DAY, FIVE, HOUR, load_panel, read_archive, stamp
from qualify import gap_score, lock
from run import write_gz
from spot_flow import FOLDS
from strategies import Offer
from subscriber import evaluate

FAMILIES = ("oi_flush","oi_growth","crowd_unwind","oi_absorption")
CONFIGS = [dict(family=f,width=w,target=t,hours=24) for f in FAMILIES for w in (2.5,4.) for t in (1.,2.)]


def prepare(store, fold):
    block = "first" if fold=="discovery" else "later"
    end = FOLDS[fold][1]
    source = read_json(HERE/"spot-flow-inputs.json")[block]
    tape = load_panel(store,end,{**source,"archives":[r for r in source["archives"] if r["kind"]!="spot"]})
    return tape, inventory_streams(store,tape,read_json(HERE/f"inventory-{block}-inputs.json"),end)


def inventory_streams(store,tape,records,end):
    hour = tape.hours["close"].index
    grid = np.arange(tape.start,stamp(end),FIVE)
    oi = pd.DataFrame(np.nan,index=grid,columns=tape.symbols)
    crowd = oi.copy()
    for r in records:
        day = stamp(r["date"])
        if day>=stamp(end) or r["status"]!="verified":
            continue
        frame=read_archive(store,r)
        at=pd.to_datetime(frame.create_time,utc=True).astype("int64")//10**6
        if not (frame.symbol.eq(r["symbol"]).all() and at.between(day,day+DAY-1).all() and (at%FIVE==0).all()):
            raise ValueError(f"Wrong contract or clock for {r['url']}")
        unique = ~at.duplicated(keep=False)
        for column,dest in (("sum_open_interest",oi),("count_long_short_ratio",crowd)):
            nums=pd.to_numeric(frame[column],errors="coerce")
            good=unique & np.isfinite(nums) & (nums>0)
            dest.loc[at[good],r["symbol"]]=nums[good].to_numpy()
    # A full three-hour native observation path is required. No fill or interpolation.
    oi=np.log(oi.where(oi.rolling(37).count()==37))
    crowd=np.log(crowd.where(crowd.rolling(37).count()==37))
    # Use :55 or earlier for a decision at the next :00.
    def hourly(f):
        result=f.reindex(hour-FIVE)
        result.index=hour
        return result
    oi,crowd=hourly(oi),hourly(crowd)
    change=oi-oi.shift(3)
    z=(change-change.shift().rolling(48).mean())/change.shift().rolling(48).std().clip(lower=.002)
    crowded=(crowd-crowd.shift().rolling(48).mean())/crowd.shift().rolling(48).std().clip(lower=.02)
    c,h,l,q,buy=(tape.hours[k] for k in ("close","high","low","quote_volume","taker_buy_quote_volume"))
    tr=h.combine(c.shift(),np.maximum)-l.combine(c.shift(),np.minimum)
    atr=tr.rolling(20).mean()
    position=(c-l)/(h-l).replace(0,np.nan)
    flow=2*buy/q-1
    move=(c-c.shift(3))/atr
    valid=tape.observed & c.notna().rolling(74).sum().eq(74) & z.notna()
    btc=c["BTCUSDT"]/c["BTCUSDT"].shift(24)-1
    regime=np.where(btc.abs()>.015,np.where(btc>0,"up","down"),"range")
    streams={}
    for side in (1,-1):
        loc=position if side==1 else 1-position
        masks={
            "oi_flush":(z<-1.15)&(change<-.004)&(side*move<-.8)&(loc>.4),
            "oi_growth":(z>.8)&(change>0)&(side*move>.65)&(loc>.55),
            "crowd_unwind":(side*crowded<-1)&(z<-.65)&(side*move>.15),
            "oi_absorption":(z<-1)&(change<0)&(move.abs()<.5)&(side*flow>.055)&(loc>.6),
        }
        for family,mask in masks.items():
            watch=(mask&valid).fillna(False)
            confirms=watch.shift(1,fill_value=False)&valid&(side*c.diff()>0)&(loc>.55)
            ii,jj=np.where(confirms)
            offers=[Offer(int(hour[i]),c.columns[j],side,float(c.iat[i,j]),float(atr.iat[i,j]),
                          float(loc.iat[i,j]+min(3,abs(z.iat[i-1,j]))/3),family,str(regime[i]),int(hour[i])-HOUR)
                    for i,j in zip(ii,jj)]
            streams[family,side]=watch,offers
    return streams


def screen(store):
    path=Path(__file__).resolve()
    files=[path,*[path.parent/f for f in ("inventory_inputs.py","panel.py","subscriber.py","spot_flow.py","strategies.py",
                                          "qualify.py","acquire.py","run.py")],
           *[path.parents[1]/"foundation"/f for f in ("data.py","campaign.py")]]
    dates=["2025-05-01T00:00:00Z","2025-09-01T00:00:00Z"]
    adapter="mission-B-lagged-exchange-inventory"
    plan=dict(adapter=adapter,development_utc=dates,candidates=CONFIGS,mechanisms=FAMILIES,
              screen_gates=dict(min_completed=40,expectancy_above_r=0,min_pf=1.5))
    context=dict(adapter=adapter,market="crypto",stage=3,development_utc=dates,
                 code={str(f.relative_to(ROOT)):checksum(f) for f in files},
                 data={n:checksum(HERE/n) for n in ("inventory-first-inputs.json","spot-flow-inputs.json")},
                 runtimes=dict(python=platform.python_version(),numpy=np.__version__,pandas=pd.__version__))
    receipt=screen_prepared(plan,store,context,dict(store=str(store)),["python",str(path.relative_to(ROOT)),"worker"])
    rows=[read_json(store/"runs"/(r["trial"]+".json")) for r in receipt["results"]]
    out=HERE/"inventory-discovery.json.gz"
    write_gz(out,dict(plan=receipt["plan"],context=context,rows=rows))
    selected=[]
    for family in FAMILIES:
        contenders=[]
        for row in rows:
            cfg,r=row["candidate"],row["result"]
            if cfg["family"]!=family:
                continue
            ms=[x["expectancy_r"] for x in r["arms"]["15"]["costs"]["15"]["months"].values()]
            if r["completed"]>=40 and r["expectancy_r"]>0 and sum(x>0 for x in ms)>=2:
                contenders.append((-min(ms),-r["expectancy_r"],row["trial"],cfg))
        if contenders:
            selected.append(min(contenders)[3])
    lock(HERE/"inventory-nominees.json",dict(candidates=selected,discovery_sha256=checksum(out)))
    print("Frozen inventory nominees",selected,flush=True)


def chronology(store,fold):
    names=read_json(HERE/"inventory-nominees.json")
    if checksum(HERE/"inventory-discovery.json.gz")!=names["discovery_sha256"] or not names["candidates"]:
        raise ValueError("Inventory nominees unavailable")
    if fold=="selection":
        configs=names["candidates"]
        families=[v for size in range(1,min(3,len(configs))+1) for v in combinations(configs,size)]
    else:
        lockfile=read_json(HERE/"inventory-transfer-lock.json")
        if lockfile["selection_sha256"]!=checksum(HERE/"inventory-selection.json.gz"):
            raise ValueError("Selection evidence changed")
        families=[lockfile["configs"]]
    p,streams=prepare(store,fold)
    books=[]
    for cfg in families:
        r,ledger=evaluate(p,streams,cfg,fold,ledger=True,interval=FOLDS[fold])
        books.append(dict(result=r,ledger=ledger))
    books.sort(key=lambda x:(x["result"]["expectancy_r"]<=0,gap_score(x["result"]),-x["result"]["expectancy_r"],
                             json.dumps(x["result"]["configs"],sort_keys=True)))
    out=HERE/f"inventory-{fold}.json.gz"
    write_gz(out,books)
    r=books[0]["result"]
    if fold=="selection":
        lock(HERE/"inventory-transfer-lock.json",dict(configs=r["configs"],selection_sha256=checksum(out)))
    print(fold,{k:r[k] for k in ("configs","modeled_per_nairobi_day","completed","win_rate","profit_factor","expectancy_r")})


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage",choices=("worker","discovery","selection","transfer"))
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
    elif args.stage=="discovery":
        screen(args.store.resolve())
    else:
        chronology(args.store.resolve(),args.stage)
