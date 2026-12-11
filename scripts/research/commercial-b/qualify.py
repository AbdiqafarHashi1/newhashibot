"""Lock nominees, compare chronological portfolios, freeze once and audit internal transfer."""
import argparse
from collections import Counter
import gzip
from itertools import combinations
import json
from pathlib import Path
import re

import numpy as np

from acquire import HERE, atomic_json, checksum, read_json
from panel import DAY, FIVE, load_panel, stamp
from run import experiment, write_gz
from subscriber import FOLDS, evaluate, result_stats


def family_id(name):
    if name.startswith("pooled_"):
        return "pooled"
    return re.sub(r"_retest_(?:shallow|deep)$","",name)


def lock(path,value):
    if path.exists() and read_json(path)!=value:
        raise ValueError(f"Decision already frozen in {path.name}")
    if not path.exists():
        atomic_json(path,value)


def nominate():
    groups={}
    pins={}
    trials=0
    for gen in range(1,7):
        path=HERE/f"g{gen}-discovery.json.gz"
        pins[path.name]=checksum(path)
        book=json.loads(gzip.decompress(path.read_bytes()))
        for row in book["rows"]:
            trials+=1
            cfg,r=row["candidate"],row["result"]
            months=[m["expectancy_r"] for m in r["arms"]["15"]["costs"]["15"]["months"].values()]
            if r["completed"]<40 or r["expectancy_r"]<=0 or sum(x>0 for x in months)<2:
                continue
            key=family_id(cfg["family"])
            groups.setdefault(key,[]).append(dict(generation=gen,cfg=cfg,trial=row["trial"],worst_month=min(months),
                                                  expectancy_r=r["expectancy_r"]))
    choices=[sorted(rows,key=lambda r:(-r["worst_month"],-r["expectancy_r"],r["trial"]))[0] for _,rows in sorted(groups.items())]
    frozen=dict(trials=trials,eligible_count=sum(map(len,groups.values())),inputs=pins,nominees=choices)
    lock(HERE/"nominees.json",frozen)
    print(trials,"trials;",len(choices),"entry families")
    for n in choices:
        print(n["cfg"],round(n["worst_month"],4))


def streams_for(store,fold,nominees):
    tape=load_panel(store,FOLDS[fold][1])
    streams={}
    for gen in sorted({n["generation"] for n in nominees}):
        _,build=experiment(gen,store)
        required={n["cfg"]["family"] for n in nominees if n["generation"]==gen}
        streams.update({k:v for k,v in build(tape).items() if k[0] in required})
    return tape,streams


def gap_score(r):
    metrics=[r["modeled_per_nairobi_day"],r["win_rate"] or 0,r["profit_factor"] or 0]
    return sum(max(0,1-m/t) for m,t in zip(metrics,(4,.65,1.5)))


def select(store):
    frozen=read_json(HERE/"nominees.json")
    for name,digest in frozen["inputs"].items():
        if checksum(HERE/name)!=digest:
            raise ValueError("Discovery evidence changed")
    noms=frozen["nominees"]
    tape,streams=streams_for(store,"selection",noms)
    book=[]
    for width in range(1,min(3,len(noms))+1):
        for portfolio in combinations(noms,width):
            res,_=evaluate(tape,streams,[n["cfg"] for n in portfolio],"selection")
            book.append(dict(ids=[n["trial"] for n in portfolio],result=res))
    def ordering(item):
        r=item["result"]
        return (not(r["expectancy_r"]>0 and (r["profit_factor"] or 0)>1),gap_score(r)>0,
                gap_score(r),-r["expectancy_r"],item["ids"])
    book.sort(key=ordering)
    # A reference-only diagnostic is frozen even if no portfolio passes September mechanics.
    chosen=book[0]
    pin=HERE/"selection.json.gz"
    write_gz(pin,book)
    r=chosen["result"]
    decision=dict(nominees_sha256=checksum(HERE/"nominees.json"),selection_sha256=checksum(pin),
                  portfolios=len(book),ids=chosen["ids"],cfgs=r["configs"],qualifies_selection=gap_score(r)==0 and r["expectancy_r"]>0,
                  positive_selection_portfolios=sum(x["result"]["expectancy_r"]>0 for x in book))
    lock(HERE/"transfer-lock.json",decision)
    print(decision)
    print({k:r[k] for k in ("publishable","modeled_per_nairobi_day","completed","win_rate","profit_factor","expectancy_r")})


def metrics_for_rows(ledger):
    values=[]
    for e in ledger:
        r=e["arrivals"][15]
        if "gross_r" in r:
            values.append(r["gross_r"]-r["funding_r"]-.0015*r["side_notional_r"])
    return result_stats(values)


def audit(tape,streams,noms,fold):
    cfgs=[n["cfg"] for n in noms]
    r,ledger=evaluate(tape,streams,cfgs,fold,ledger=True)
    a,b=map(stamp,FOLDS[fold])
    arms=r["arms"][15]["costs"][15]
    counts=r["daily"]
    days=list(counts)
    wins=Counter()
    gross_p=Counter()
    gross_l=Counter()
    completions=Counter()
    for e in ledger:
        t=e["arrivals"][15]
        if "gross_r" not in t:
            continue
        net=t["gross_r"]-t["funding_r"]-.0015*t["side_notional_r"]
        day=e["day"]
        wins[day]+=net>0
        completions[day]+=1
        gross_p[day]+=max(0,net)
        gross_l[day]+=max(0,-net)
    # Circular seven-day synchronized blocks. All symbols travel together, including zero dates.
    rng=np.random.default_rng(290)
    blocks=(rng.integers(0,len(days),size=(2000,(len(days)+6)//7,1))+np.arange(7))%len(days)
    sampled=blocks.reshape(2000,-1)[:,:len(days)]
    def totals(by_day):
        return np.array([by_day[d] for d in days])[sampled].sum(axis=1)
    def ci(v):
        finite=v[np.isfinite(v)]
        return np.quantile(finite,[.025,.5,.975]).tolist() if len(finite) else []
    with np.errstate(invalid="ignore",divide="ignore"):
        block_ci=dict(frequency=ci(totals(counts)/len(days)),win_rate=ci(totals(wins)/totals(completions)),
                      pf=ci(totals(gross_p)/totals(gross_l)),
                      expectancy_r=ci((totals(gross_p)-totals(gross_l))/totals(completions)))
    raw={(e.at,e.symbol,e.side) for (family,_),(_,offers) in streams.items() if family in {c["family"] for c in cfgs}
         for e in offers if a+DAY<=e.watch_at and e.at<b-DAY}
    # Re-run arbitration after excluding the asset, so displaced candidates may be selected.
    exclusions={}
    for symbol in sorted({sym for _,sym,_ in raw}):
        reduced={k:(w.drop(columns=[symbol],errors="ignore"),[o for o in offers if o.symbol!=symbol])
                 for k,(w,offers) in streams.items()}
        replay,_=evaluate(tape,reduced,cfgs,fold)
        exclusions[symbol]={k:replay[k] for k in ("completed","win_rate","profit_factor","expectancy_r","modeled_per_nairobi_day")}
    # Matched gross first passage independent of the chosen exit, bounded by stop and 24 hours.
    touches=[]
    for e in ledger:
        o=e["confirmed_at"]; i=(o-tape.start)//FIVE
        path=tape.native[e["symbol"]][i:min(i+288,(b-tape.start)//FIVE)]
        risk=abs(e["price"]-e["stop"]);side=e["side"]
        highs=(path[:,1 if side==1 else 2]-e["price"])*side/risk
        lows=(path[:,2 if side==1 else 1]-e["price"])*side/risk
        barriers=np.flatnonzero(~np.isfinite(path).all(axis=1)|(lows<=-1))
        n=int(barriers[0]) if len(barriers) else len(path)
        # Favorable excursion in a stop/gap candle is unobservable before the adverse event.
        touches.append(dict(id=e["signal_id"],max_favorable_before_stop_r=float(max(0,highs[:n].max())) if n else 0.,
                            max_adverse_before_stop_r=float(min(0,lows[:n].min())) if n else 0.,
                            stop_or_gap_minutes=5*(n+1) if n<len(path) else None,
                            first_touch_minutes={level:5*(int(indices[0])+1) if len(indices) else None
                             for level in (.5,1,1.5,2,3,5) for indices in [np.flatnonzero(highs[:n]>=level)]}))
    deltas={}
    for n in noms:
        component,_=evaluate(tape,streams,[n["cfg"]],fold)
        deltas[n["cfg"]["family"]]={k:component[k] for k in ("publishable","completed","win_rate","net_r","profit_factor")}
    return dict(result=r,ledger=ledger,unique_raw_confirmation_keys=len(raw),bootstrap_95=block_ci,
                leave_one_asset_out=exclusions,components=deltas,first_passage=touches,
                input_manifest_sha256=checksum(HERE/"inputs.json"),premium_manifest_sha256=checksum(HERE/"premium-inputs.json"))


def transfer(store):
    decision=read_json(HERE/"transfer-lock.json")
    if checksum(HERE/"nominees.json")!=decision["nominees_sha256"] or checksum(HERE/"selection.json.gz")!=decision["selection_sha256"]:
        raise ValueError("Selection receipt mismatch")
    noms=[n for n in read_json(HERE/"nominees.json")["nominees"] if n["trial"] in decision["ids"]]
    for fold in FOLDS:
        tape,streams=streams_for(store,fold,noms)
        book=audit(tape,streams,noms,fold)
        write_gz(HERE/f"{fold}-chosen.json.gz",book)
        r=book["result"]
        print(fold,{k:r[k] for k in ("modeled_per_nairobi_day","completed","win_rate","profit_factor","expectancy_r","zero_days")},flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage",choices=["nominate","select","transfer"])
    p.add_argument("--store",type=Path,required=True)
    args=p.parse_args()
    if args.stage=="nominate":
        nominate()
    elif args.stage=="select":
        select(args.store)
    else:
        transfer(args.store)
