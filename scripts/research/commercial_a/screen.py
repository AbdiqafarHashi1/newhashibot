"""Standalone stop-first signal screen using Mission 0's resumable trial worker."""
import argparse
import json
import platform
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd
from signals import EXITS, FAMILIES, H, NAIVE, TRAIN, VALID, WARM, Features, configs
from inputs import EVIDENCE, ROOT, STORE, atomic_json
from data import checksum, read_json, iso
from campaign import screen_prepared, fingerprint


@lru_cache(maxsize=1)
def features(end):
    return Features(end)


def outcomes(feat,c,start,end,stress=False):
    hours=c["hours"]
    i,j,side,width=feat.events(c,start,end-hours*H)
    delay=1 if stress else 0
    i=i+delay
    keep=(i+hours<len(feat.clock))&(feat.clock[np.minimum(i+hours,len(feat.clock)-1)]<end)
    i,j,side,width=(a[keep] for a in (i,j,side,width))
    p={k:v.to_numpy() for k,v in feat.p.items()}
    commission=.00075 if stress else .0006
    slip=.001 if stress else .0005
    entry=p["open"][i,j]*(1+side*slip)
    stop=entry-side*width
    target=entry+side*c["reward"]*width
    valid=(stop>0)&(target>0)
    i,j,side,width,entry,stop,target=(a[valid] for a in (i,j,side,width,entry,stop,target))
    effective_stop=stop*(1-side*slip)
    liability=side*(entry-effective_stop)+commission*(entry+effective_stop)
    n=len(i)
    live=np.ones(n,dtype=bool)
    endidx=i+hours
    carry=np.zeros(n)
    exit_ref=p["open"][endidx,j].copy()
    reason=np.full(n,"time",dtype="<U10")
    mfe=np.zeros(n);mae=np.zeros(n);time_mfe=np.zeros(n,dtype=int);dual=np.zeros(n,dtype=bool)
    for k in range(hours+1):
        a=np.flatnonzero(live)
        if not len(a):
            break
        t=i[a]+k; col=j[a]; s=side[a]
        o=p["open"][t,col]
        hi=np.where(s>0,p["high"][t,col],p["low"][t,col])
        lo=np.where(s>0,p["low"][t,col],p["high"][t,col])
        if k:
            rate=np.nan_to_num(p["rate"][t,col])
            carry[a]-=s*p["mark"][t,col]*rate
        os=s*(o-stop[a])<=0
        ot=s*(o-target[a])>=0
        stop_hit=((s*(lo-stop[a])<=0)&(k<hours)&~ot)|os
        take=((s*(hi-target[a])>=0)&(k<hours)&~stop_hit)|ot
        dual[a]|=(s*(lo-stop[a])<=0)&(s*(hi-target[a])>=0)&~os&~ot&(k<hours)
        closed=stop_hit|take|(k==hours)
        favorable=np.where(stop_hit|os|ot|(k==hours),o,np.where(take,target[a],hi))
        adverse=np.where(stop_hit,np.where(os,o,stop[a]),np.where(ot|(k==hours),o,lo))
        fr=s*(favorable-entry[a])/width[a]
        time_mfe[a]=np.where(fr>mfe[a],k+1,time_mfe[a])
        mfe[a]=np.maximum(mfe[a],fr)
        mae[a]=np.minimum(mae[a],s*(adverse-entry[a])/width[a])
        b=a[closed]
        exit_ref[b]=np.where(stop_hit,np.where(os,o,stop[a]),np.where(take,target[a],o))[closed]
        reason[b]=np.where(stop_hit,"stop",np.where(take,"target","time"))[closed]
        endidx[b]=(t+np.where(os|ot|(k==hours),0,1))[closed]
        live[b]=False
    exit_price=exit_ref*(1-side*(slip+(stress*.0005)*(reason=="stop")))
    fees=commission*(entry+exit_price)
    slip_cost=np.abs(entry-p["open"][i,j])+np.abs(exit_price-exit_ref)
    net=(side*(exit_price-entry)-fees+carry)/liability
    # All real signals exist irrespective of future outcomes. Account arms use the full event list.
    # Standalone trades only compete against earlier opens on the same symbol.
    available=np.zeros(len(feat.symbols),int)
    selected=[]
    for k,(time,symbol) in enumerate(zip(i,j)):
        if time>=available[symbol]:
            selected.append(k)
            available[symbol]=endidx[k]
    s=np.array(selected,dtype=int)
    return pd.DataFrame(dict(entry_at=feat.clock[i[s]],exit_at=feat.clock[endidx[s]],symbol=np.asarray(feat.symbols)[j[s]],
                             side=side[s],net=net[s],gross=(net+(fees+slip_cost-carry)/liability)[s],
                             fees=(fees/liability)[s],slip=(slip_cost/liability)[s],funding=(carry/liability)[s],
                             hours=endidx[s]-i[s],mfe=mfe[s],mae=mae[s],time_mfe=time_mfe[s],reason=reason[s],
                             dual=dual[s],giveback=(mfe*width/liability-net)[s])),n


def metrics(frame):
    n=len(frame)
    s=frame.net
    losses=float(-s.clip(upper=0).sum())
    return dict(completed=n,net_r=float(s.sum()),gross_r=float(frame.gross.sum()),expectancy_r=float(s.mean()) if n else 0.,
                profit_factor=float(s.clip(lower=0).sum()/losses) if losses else None,
                wins=int((s>0).sum()),mean_hours=float(frame.hours.mean()) if n else None,
                mfe=float(frame.mfe.mean()) if n else None,mae=float(frame.mae.mean()) if n else None,
                time_mfe_hours=float(frame.time_mfe.mean()) if n else None,
                mean_giveback_net_r=float(frame.giveback.mean()) if n else None,
                exit_counts={str(k):int(v) for k,v in frame.reason.value_counts().items()},
                ambiguous_stop_first=int(frame.dual.sum()),fees_r=float(frame.fees.sum()),
                slippage_r=float(frame.slip.sum()),funding_r=float(frame.funding.sum()),
                by_side={str(k):float(v) for k,v in frame.groupby("side").net.sum().items()},
                by_symbol={str(k):float(v) for k,v in frame.groupby("symbol").net.sum().items()})


def evaluate(c,fold):
    start,end=TRAIN if fold=="train" else VALID
    ft=features(end)
    boundaries=(start,1751328000,end) if fold=="train" else (start,1777593600,end)
    parts=[];adverse=[];raw=0
    for n,(a,b) in enumerate(zip(boundaries,boundaries[1:])):
        # Purge overlapping labels and leave the largest strategy horizon as an embargo across folds.
        low=a+(72*H if n or fold=="validation" else 0)
        frame,count=outcomes(ft,c,low,b)
        stressed,_=outcomes(ft,c,low,b,True)
        parts.append(frame);adverse.append(stressed);raw+=count
    df=pd.concat(parts,ignore_index=True)
    result=metrics(df)
    blocks=df.groupby((df.exit_at-start)//(30*86400)).net.sum().to_dict()
    weekly=df.groupby((df.exit_at-start)//(7*86400)).net.sum().to_dict()
    result.update(raw=raw,halves=[metrics(f)["expectancy_r"] for f in parts],
                  half_counts=list(map(len,parts)),adverse=metrics(pd.concat(adverse,ignore_index=True)),
                  blocks=[float(blocks.get(i,0)) for i in range(1+(end-start-1)//(30*86400))],
                  weeks=[float(weekly.get(i,0)) for i in range(1+(end-start-1)//(7*86400))],
                  index_missing_symbol_hours=ft.index_misses)
    return result


def eligible(row):
    r=row["result"]
    return (r["completed"]>=30 and r["profit_factor"] is not None and r["profit_factor"]>=1.1
            and min(r["halves"])>0 and r["net_r"]>max(r["blocks"]) and r["adverse"]["net_r"]>0
            and row["candidate"]["family"] not in NAIVE)


def run(generation,fold,candidates):
    start,end=TRAIN if fold=="train" else VALID
    paths=("signals.py","screen.py","inputs.py")
    deps={str(p.relative_to(ROOT)):checksum(p) for p in [*(Path(__file__).parent/n for n in paths),
          ROOT/"scripts/research/foundation/data.py",ROOT/"scripts/research/mission1/qualification_b_screen.py",
          ROOT/"docs/research/mission1-20261202/qualification-b-protocol.json",EVIDENCE/"PROTOCOL.md"]}
    if generation!="g1":
        gen=Path(__file__).with_name("generations.py")
        deps[str(gen.relative_to(ROOT))]=checksum(gen)
    if generation in ("g3","frozen"):
        gen=Path(__file__).with_name("third.py")
        deps[str(gen.relative_to(ROOT))]=checksum(gen)
    registered=read_json(EVIDENCE/"inputs.json")["objects"]+read_json(EVIDENCE/"index-manifest.json")["objects"]
    inputs={r.get("url") or r["urls"][0]:r["sha256"] for r in registered if pd.Timestamp(r["start"]).timestamp()<end}
    adapter="commercial-a-hourly-"+fold
    bounds=[iso(WARM*1000),iso(end*1000)]
    plan=dict(adapter=adapter,development_utc=bounds,candidates=candidates,
              mechanisms=sorted({c["family"] for c in candidates}),screen_gates=dict(min_completed=30,expectancy_above_r=0,min_pf=1.1))
    ctx=dict(adapter=adapter,market="crypto",development_utc=bounds,stage=3,data=inputs,code=deps,
             runtimes=dict(python=platform.python_version(),numpy=np.__version__,pandas=pd.__version__),
             fold=fold,contract="Binance perpetual reference $25k pre-account fixed-risk R; protocol and costs pinned")
    packet=dict(fold=fold,generation=generation)
    result=screen_prepared(plan,STORE,ctx,packet,["python","scripts/research/commercial_a/screen.py","--worker"])
    rows=[read_json(STORE/"runs"/(r["trial"]+".json")) for r in result["results"]]
    for r in rows:
        r["development_gate"]=eligible(r)
    from reference import packed
    packed(EVIDENCE/(generation+"-"+fold+".json.gz"),dict(plan_id=result["plan"],identity=ctx,rows=rows))
    for r in sorted(rows,key=lambda r:-min(r["result"]["halves"]))[:6]:
        m=r["result"];print(r["candidate"]["id"],m["completed"],round(m["net_r"],1),m["halves"],r["development_gate"],flush=True)
    print(generation,fold,len(rows),"eligible",sum(r["development_gate"] for r in rows),flush=True)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--worker",action="store_true")
    p.add_argument("--generation",default="g1")
    p.add_argument("--fold",choices=["train","validation"],default="train")
    args=p.parse_args()
    if args.worker:
        for line in sys.stdin:
            req=json.loads(line)
            if req["generation"] in ("g3","frozen"):
                import third
                third.install()
            elif req["generation"]=="g2":
                import generations
                generations.install()
            print(json.dumps(evaluate(req["candidate"],req["fold"]),allow_nan=False),flush=True)
        return
    if args.fold=="validation":
        candidates=read_json(EVIDENCE/"internal-freeze.json")["candidates"]
    elif args.generation=="g1":
        candidates=configs()
    elif args.generation=="g3":
        import third
        candidates=third.plan("g3")
    else:
        import generations
        candidates=generations.plan(args.generation)
    run(args.generation,args.fold,candidates)


if __name__=="__main__":
    main()

