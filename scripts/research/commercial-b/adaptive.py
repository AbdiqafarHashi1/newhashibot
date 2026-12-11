"""Matched, daily walk-forward regime eligibility and opportunity-ranking ablations."""
import argparse
from collections import Counter, defaultdict
from dataclasses import replace
from itertools import groupby
from pathlib import Path

import numpy as np
import pandas as pd

from acquire import HERE, checksum, read_json
from inventory import inventory_streams
from panel import DAY, load_panel, stamp
from qualify import gap_score, lock
from run import write_gz
from spot_flow import flow_streams, spot_fields
from subscriber import evaluate, result_stats, trade

FOLDS={"training":("2025-06-01","2025-09-01"),"selection":("2025-12-01","2026-01-01"),
       "internal":("2026-01-01","2026-03-01"),"spring":("2026-03-01","2026-06-01"),
       "summer":("2026-06-01","2026-09-01")}
POLICIES=("static","pooled_rank","regime_rank","regime_eligibility","regime_both")
MISSING={"invalidated_before_arrival","target_before_arrival","outside_entry_zone"}


def regimes(prices):
    btc=prices["BTCUSDT"]
    move=btc/btc.shift(24)-1
    average=prices.rolling(24).mean()
    breadth=(prices>average).mean(axis=1).where((prices.notna()&average.notna()).all(axis=1))
    vol=np.log(btc).diff().rolling(24).std()
    baseline=vol.shift().rolling(14*24).median()
    trend=pd.Series(np.select([(move>.015)&(breadth>=.6),(move<-.015)&(breadth<=.4)],[1,-1],default=0),index=prices.index)
    return {int(t):(int(trend.at[t]),"high" if vol.at[t]>1.25*baseline.at[t] else "normal")
            for t in prices.index[move.notna()&breadth.notna()&vol.notna()&baseline.gt(0)]}


def state_name(state,side):
    if state is None:
        return "unknown"
    trend,vol=state
    return ("range" if trend==0 else "aligned" if trend==side else "opposed")+"/"+vol


def cohort(store,fold):
    start,end=FOLDS[fold]
    block="first" if fold=="training" else "later" if fold in ("selection","internal") else "adaptive"
    src=read_json(HERE/"adaptive-inputs.json") if block=="adaptive" else read_json(HERE/"spot-flow-inputs.json")[block]
    funding_prices=[r for r in src["archives"] if r["kind"]!="spot"]
    tape=load_panel(store,end,{**src,"archives":funding_prices})
    raw={**flow_streams(tape,spot_fields(store,tape,src["archives"])),
         **inventory_streams(store,tape,read_json(HERE/f"inventory-{block}-inputs.json"),end)}
    configs=read_json(HERE/"spot-flow-transfer-lock.json")["configs"]+read_json(HERE/"inventory-transfer-lock.json")["configs"]
    incl={c["family"] for c in configs}
    streams={k:v for k,v in raw.items() if k[0] in incl}
    floor,ceiling=stamp(start)+DAY,stamp(end)-DAY
    offers=sorted((e for _,rows in streams.values() for e in rows if e.watch_at>=floor and e.at<ceiling),
                  key=lambda e:(e.at,e.symbol,e.family,-e.side))
    location=(tape.hours["close"]-tape.hours["low"])/(tape.hours["high"]-tape.hours["low"])
    return tape,streams,configs,offers,regimes(tape.hours["close"]),location


def summarize_history(history,midnight):
    family=defaultdict(lambda:np.zeros(3))
    local=defaultdict(lambda:np.zeros(3))
    for event in history:
        at,name,regime,value,weight=event
        if value is None or not midnight-180*DAY<=at<=midnight-2*DAY:
            continue
        contribution=weight*np.array([1.,np.clip(value,-3,3),float(value>0)])
        family[name]+=contribution
        if regime!="unknown":
            local[name,regime]+=contribution
    return family,local


def estimate(family,local,name,state):
    n,r,w=family[name]
    pooled_r,pooled_p=r/(n+40),(w+20)/(n+40)
    k,rs,ws=local[name,state]
    local_r,local_p=(rs+24*pooled_r)/(k+24),(ws+24*pooled_p)/(k+24)
    return dict(weight=float(k),mean=float(local_r),pooled=float(pooled_r+.35*(pooled_p-.5)),
                ranked=float(local_r+.35*(local_p-.5)),eligible=bool(state!="unknown" and k>=8 and local_r>0))


def run_fold(store,fold,history):
    tape,streams,configs,offers,market,location=cohort(store,fold)
    config={c["family"]:c for c in configs}
    count=Counter((e.at,e.family) for e in offers)
    lists={p:defaultdict(list) for p in POLICIES}
    trace=[]
    day=None
    for at,batch in groupby(offers,key=lambda e:e.at):
        midnight=at//DAY*DAY
        if day!=midnight:
            pooled,cells=summarize_history(history,midnight)
            day=midnight
        ranked={p:[] for p in POLICIES}
        for e in batch:
            regime=state_name(market.get(at),e.side)
            info=estimate(pooled,cells,e.family,regime)
            loc=float(location.at[at,e.symbol]) if e.side==1 else 1-float(location.at[at,e.symbol])
            identity=f"{e.family}/{e.symbol}/{e.side}/{e.watch_at}"
            for policy in POLICIES:
                if policy in ("regime_eligibility","regime_both") and not info["eligible"]:
                    continue
                score=info["pooled"] if policy=="pooled_rank" else info["ranked"] if policy in ("regime_rank","regime_both") else 0.
                ranked[policy].append((score,loc,e.symbol,e.family,-e.side,e))
            # Only the timestamp filter in summarize_history exposes this label to any future decision.
            row=trade(tape,e,config[e.family],15,stamp(FOLDS[fold][1]))
            net=None
            if "gross_r" in row:
                net=row["gross_r"]-row["funding_r"]-.0015*row["side_notional_r"]
            elif row["status"] in MISSING:
                net=0.
            history.append([at,e.family,regime,net,1/count[(at,e.family)]])
            trace.append(dict(signal_id=identity,at=at,trained_through=midnight-2*DAY,state=regime,
                              family=e.family,location=loc,**info))
        for policy,items in ranked.items():
            items.sort(key=lambda x:(-x[0],-x[1],x[2],x[3],x[4]))
            for i,item in enumerate(items):
                e=item[-1]
                lists[policy][e.family,e.side].append(replace(e,priority=len(items)-i))
    if fold=="training":
        return
    books={}
    tags={e["signal_id"]:e["state"] for e in trace}
    for policy in POLICIES:
        modified={k:(watch,lists[policy][k]) for k,(watch,_) in streams.items()}
        r,ledger=evaluate(tape,modified,configs,fold,ledger=True,interval=FOLDS[fold])
        state_values=defaultdict(list)
        for x in ledger:
            x["asof_state"]=tags[x["signal_id"]]
            row=x["arrivals"][15]
            if "gross_r" in row:
                state_values[x["asof_state"]].append(row["gross_r"]-row["funding_r"]-.0015*row["side_notional_r"])
        ids={x["signal_id"] for x in ledger}
        if policy=="static":
            static=ids
        books[policy]=dict(result=r,ledger=ledger,regimes={s:result_stats(values) for s,values in sorted(state_values.items())},
                           gated_before_arbitration=len(offers)-r["confirmed"],added_vs_static=len(ids-static),
                           displaced_vs_static=len(static-ids))
    return dict(trace=trace,policies=books)


def netday(book):
    r=book["result"]
    return r["net_r"]/len(r["daily"])


def select(store):
    history=[]
    run_fold(store,"training",history)
    book=run_fold(store,"selection",history)
    write_gz(HERE/"adaptive-selection.json.gz",book)
    write_gz(HERE/"adaptive-history.json.gz",history)
    choices=book["policies"]
    candidate=min(POLICIES[2:],key=lambda p:(gap_score(choices[p]["result"]),-netday(choices[p]),p))
    lock(HERE/"adaptive-lock.json",dict(policy=candidate,selection_sha256=checksum(HERE/"adaptive-selection.json.gz"),
                                      history_sha256=checksum(HERE/"adaptive-history.json.gz")))
    print("December nominee",candidate,flush=True)


def forward(store):
    frozen=read_json(HERE/"adaptive-lock.json")
    for source in ("selection","history"):
        if checksum(HERE/f"adaptive-{source}.json.gz")!=frozen[source+"_sha256"]:
            raise ValueError("Adaptive selection chronology changed")
    history=read_json(HERE/"adaptive-history.json.gz")
    books={}
    for fold in ("internal","spring","summer"):
        books[fold]=run_fold(store,fold,history)
        write_gz(HERE/f"adaptive-{fold}.json.gz",books[fold])
        for policy,item in books[fold]["policies"].items():
            r=item["result"]
            print(fold,policy,r["modeled_per_nairobi_day"],r["win_rate"],r["profit_factor"],r["expectancy_r"],flush=True)
    candidate=frozen["policy"]
    def daily(policy):
        series=Counter()
        for fold in ("spring","summer"):
            r=books[fold]["policies"][policy]["result"]["arms"][15]["costs"][15]
            series.update(r["daily_net_r"])
        return series
    trial,static,pooled=(daily(p) for p in (candidate,"static","pooled_rank"))
    days=sorted(static)
    paired=np.array([trial[d]-static[d] for d in days])
    rng=np.random.default_rng(290)
    blocks=rng.integers(0,len(days)-6,size=(4000,(len(days)+6)//7))
    positions=(blocks[:,:,None]+np.arange(7)).reshape(len(blocks),-1)[:,:len(days)]
    ci=np.quantile(paired[positions].mean(axis=1),[.025,.975]).tolist()
    quarters={}
    pooled_metrics={}
    for policy in (candidate,"static"):
        values=[]
        for fold in ("spring","summer"):
            book=books[fold]["policies"][policy]
            for e in book["ledger"]:
                r=e["arrivals"][15]
                if "gross_r" in r:
                    values.append(r["gross_r"]-r["funding_r"]-.0015*r["side_notional_r"])
        pooled_metrics[policy]=result_stats(values)
    for fold in ("spring","summer"):
        experiments=books[fold]["policies"]
        c,s=experiments[candidate],experiments["static"]
        quarters[fold]=dict(commercial=gap_score(c["result"])==0 and c["result"]["expectancy_r"]>0,
                            better_expectancy=c["result"]["expectancy_r"]>s["result"]["expectancy_r"],
                            better_net_per_day=netday(c)>netday(s))
    cond=dict(quarter_gates=all(all(q.values()) for q in quarters.values()),
              beat_pooled_rank=sum(trial.values())>sum(pooled.values()),paired_lower_above_zero=ci[0]>0,
              better_pooled_win=pooled_metrics[candidate]["win_rate"]>pooled_metrics["static"]["win_rate"],
              better_pooled_pf=pooled_metrics[candidate]["profit_factor"]>pooled_metrics["static"]["profit_factor"])
    lock(HERE/"adaptive-decision.json",dict(candidate=candidate,adopt=all(cond.values()),checks=cond,quarters=quarters,
         pooled_forward=pooled_metrics,unique_nairobi_dates=len(days),paired_incremental_net_r_per_day=float(paired.mean()),
         paired_7_day_block_95=ci,seed=290,replicates=4000))
    print("Adopt",all(cond.values()),ci,flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode",choices=("selection","forward"))
    parser.add_argument("--store",required=True,type=Path)
    args=parser.parse_args()
    (select if args.mode=="selection" else forward)(args.store.resolve())
