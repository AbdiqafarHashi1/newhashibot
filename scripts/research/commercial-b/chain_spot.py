"""Miner recovery and execution-fee relief as independent, long/cash spot research rules."""
import argparse
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd

from acquire import HERE, checksum, read_json
from dated_basis import candles
from panel import DAY, FIVE, stamp
from profit_first import book, realized_risk
from run import write_gz
from strategies import Offer
from subscriber import geometry, local_day, result_stats, trade

FOLDS={"development":("2023-01-01","2025-01-01"),"transfer":("2025-01-01","2026-10-01")}
CONFIG={"BTC":dict(family="miner_recovery",width=2.,target=4.,hours=60*24),
        "ETH":dict(family="congestion_relief",width=2.,target=2.,hours=10*24)}


def price_data(store,asset,stage):
    name=f"dated-{stage}-inputs.json"
    sources=read_json(HERE/name)["objects"]
    rows=[r for r in sources if r["symbol"]==asset+"USDT" and r["kind"]=="spot5m" and r["status"]=="verified"]
    a,b=map(stamp,FOLDS[stage])
    grid=np.arange(a,b,FIVE)
    data=pd.concat([candles(store,r) for r in rows]).sort_index().reindex(grid)
    data=data.where(data.quote_volume>0)
    groups=data.groupby(grid//DAY*DAY)
    daily=groups.agg(dict(open="first",high="max",low="min",close="last")).where(groups.close.count()==288)
    prior=daily.close.shift()
    tr=pd.concat([daily.high-daily.low,(daily.high-prior).abs(),(daily.low-prior).abs()],axis=1).max(axis=1)
    valid=daily.notna().all(axis=1)&prior.notna()
    atr=pd.Series(np.nan,index=daily.index)
    for _,block in tr.where(valid).groupby((~valid).cumsum()):
        block=block.dropna()
        if len(block)>=14:
            tr_value=float(block.iloc[:14].mean())
            atr.at[block.index[13]]=tr_value
            for t,current in block.iloc[14:].items():
                tr_value+=(current-tr_value)/14
                atr.at[t]=tr_value
    return SimpleNamespace(start=a,native={asset:data[["open","high","low","close"]].to_numpy()},
                           funding={asset:np.zeros(len(grid))}),daily,atr


def chain_data(asset,stage):
    source=read_json(HERE/f"chain-{asset}-{stage}-inputs.json")
    if asset=="BTC":
        values={stamp(d):float(v) for d,v in source["hash_rate"].items()}
    else:
        values={stamp(r["day"]):int(r["burn_wei"])/1e18 if r["status"]=="verified" else np.nan for r in source["days"]}
    s=pd.Series(values,dtype=float).sort_index()
    if not np.all(np.diff(s.index)==DAY) or (s.dropna()<=0).any():
        raise ValueError("Invalid network series")
    return s


def proposals(asset,daily,atr,network,a,b):
    close=daily.close
    change=close.pct_change(fill_method=None)
    fast,slow=close.rolling(10).mean(),close.rolling(20).mean()
    mean30,mean60=network.rolling(30).mean(),network.rolling(60).mean()
    lower=mean30<mean60
    recovery=(lower.shift().rolling(14).sum()==14)&(mean30>=mean60)&mean60.notna()
    median=network.shift().rolling(28).median()
    pending=None
    for at in range(a,b,DAY):
        observation=at-3*DAY
        yesterday=at-DAY
        if observation not in network.index or not np.isfinite(network.at[observation]):
            pending=None
            continue
        if pending and at>pending["expires"]:
            pending=None
        action=False
        if asset=="BTC":
            if recovery.at[observation] and pending is None:
                pending=dict(source_day=observation,expires=at+9*DAY)
            action=pending is not None and yesterday in fast.index and fast.at[yesterday]>slow.at[yesterday]
        else:
            if observation not in change.index:
                continue
            if pending and observation>pending["source_day"]:
                action=network.at[observation]<=pending["normal"] and change.at[observation]>0
            if pending is None and network.at[observation]>2*median.at[observation] and change.at[observation]<=-.03:
                pending=dict(source_day=observation,expires=at+5*DAY,normal=float(median.at[observation]))
        if action:
            if yesterday in atr.index and np.isfinite([atr.at[yesterday],close.at[yesterday]]).all():
                yield pending,Offer(at,asset,1,float(close.at[yesterday]),float(atr.at[yesterday]),0.,
                                    CONFIG[asset]["family"],"long_cash",at)
            pending=None


def run(store,stage,only=None,partial=False,prefix_file="chain-ETH-verified-blocks.json.gz"):
    first,last=map(stamp,FOLDS[stage])
    if partial:
        retained=book(prefix_file)
        last=min(last,stamp(retained["first_missing"])+3*DAY)
    if stage=="development":
        rules=[only] if only else sorted(CONFIG)
    else:
        previous=f"chain-{only}-development.json.gz" if only else "chain-development.json.gz"
        rules=book(previous)["advance"]
    receipts={}
    sources={f"dated-{stage}-inputs.json":checksum(HERE/f"dated-{stage}-inputs.json"),"CHAIN.md":checksum(HERE/"CHAIN.md")}
    for asset in rules:
        source=prefix_file if partial else f"chain-{asset}-{stage}-inputs.json"
        sources[source]=checksum(HERE/source)
        tape,daily,atr=price_data(store,asset,stage)
        network=(pd.Series({stamp(r["day"]):int(r["burn_wei"])/1e18 for r in retained["days"]
                            if r["day"]<retained["first_missing"]}).sort_index() if partial else chain_data(asset,stage))
        cfg=CONFIG[asset]
        busy=skipped=0
        entries=[]
        for observed,e in proposals(asset,daily,atr,network,first,last):
            if e.at<busy:
                skipped+=1
                continue
            plan=geometry(e,cfg)
            if plan.stop<=0:
                continue
            arms={str(lag):trade(tape,e,cfg,lag,last) for lag in (0,5,15)}
            busy=arms["0"]["until"]
            entries.append(dict(at=e.at,source_day=observed["source_day"],price=e.entry,stop=plan.stop,target=plan.target,
                          entry_min=e.entry-.35*plan.width,entry_max=e.entry+.35*plan.width,deadline=e.at+cfg["hours"]*3600000,
                          arrivals=arms))
        summaries={}
        for delay in (0,5,15):
            for cost in (15,25):
                monthly={str(m):0. for m in pd.period_range(pd.Timestamp(first,unit="ms"),pd.Timestamp(last-1,unit="ms"),freq="M")}
                net=[]
                for e in entries:
                    r=e["arrivals"][str(delay)]
                    if "gross_r" in r and r["until"]<last:
                        v=r["gross_r"]-cost/10000*r["side_notional_r"]
                        net.append((r["until"],v))
                        month=local_day(r["until"])[:7]
                        monthly[month]=monthly.get(month,0.)+v
                vals=[x for _,x in sorted(net)]
                summaries[f"{delay}m/{cost}bps"]=dict(**result_stats(vals),**realized_risk(vals),monthly_r=monthly,
                    completed_per_day=len(net)*DAY/(last-first),statuses=dict(Counter(e["arrivals"][str(delay)]["status"] for e in entries)))
        receipts[asset]=dict(overlapping_missed=skipped,entries=entries,arms=summaries)
        print(asset,stage,{k:summaries["15m/25bps"][k] for k in ("completed","wins","profit_factor","expectancy_r")},flush=True)
    advance=[asset for asset,r in receipts.items() if (r["arms"]["15m/25bps"]["profit_factor"] or 0)>=1.5 and
             r["arms"]["15m/25bps"]["expectancy_r"]>0]
    filename=f"chain-{only}-{stage}.json.gz" if only else f"chain-{stage}.json.gz"
    result=dict(sources=sources,rules=receipts,advance=advance,provider_delivered=None)
    if partial:
        filename=("chain-ETH-prefix.json.gz" if prefix_file=="chain-ETH-verified-blocks.json.gz"
                  else prefix_file.replace("chain-ETH-blocks-","chain-ETH-prefix-"))
        result.update(advance=[],scope="incomplete development",decision_start=first,cutoff_exclusive=last)
    write_gz(HERE/filename,result)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage",choices=FOLDS)
    p.add_argument("--asset",choices=CONFIG)
    p.add_argument("--verified-prefix",action="store_true")
    p.add_argument("--prefix-file",choices=[x.name for x in HERE.glob("chain-ETH-blocks-*.json.gz")],
                   help="Use a newer retained partial source snapshot.")
    p.add_argument("--store",type=Path,required=True)
    a=p.parse_args()
    if (a.verified_prefix or a.prefix_file) and (a.asset,a.stage)!=("ETH","development"):
        p.error("Only ETH development supports a verified prefix")
    run(a.store.resolve(),a.stage,a.asset,a.verified_prefix or bool(a.prefix_file),
        a.prefix_file or "chain-ETH-verified-blocks.json.gz")
