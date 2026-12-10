"""Standalone inventory rejection and first-day range acceptance on newly observed perpetuals."""
import argparse
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd

from acquire import HERE, checksum, read_json
from edge_inputs import PERIODS
from panel import DAY, FIVE, HOUR, read_archive, stamp
from profit_first import book, calendars, realized_risk
from run import write_gz
from strategies import Offer
from subscriber import geometry, local_day, result_stats, trade

RULES={"inventory_rejection":dict(width=1.,target=2.,hours=48),"first_day_acceptance":dict(width=1.,target=3.,hours=72)}


def market(store,symbol,records,month,end):
    start=stamp(month+"-01")
    limit=min(end,int((pd.Timestamp(start,unit="ms",tz="UTC")+pd.offsets.MonthBegin(2)).timestamp()*1000))
    clock=np.arange(start,limit,FIVE)
    frames=[]
    settlements=[]
    funded=set()
    for r in records:
        if r["symbol"]!=symbol or r["status"]!="verified":
            continue
        d=read_archive(store,r)
        m=stamp(r["month"]+"-01")
        next_month=int((pd.Timestamp(m,unit="ms")+pd.offsets.MonthBegin()).timestamp()*1000)
        if r["kind"]=="fundingRate":
            if not (d.calc_time.between(m,next_month-1).all() and d.calc_time.is_unique and d.calc_time.is_monotonic_increasing
                    and np.isfinite(d.last_funding_rate).all() and d.funding_interval_hours.between(1,24).all()):
                raise ValueError("Malformed listing funding")
            funded.add(r["month"])
            settlements.extend(zip(d.calc_time,d.last_funding_rate,d.funding_interval_hours))
        elif r["kind"]=="klines":
            if not (d.open_time.between(m,next_month-1).all() and d.open_time.is_unique and d.open_time.is_monotonic_increasing
                    and (d.open_time%FIVE==0).all() and (d.close_time==d.open_time+FIVE-1).all()):
                raise ValueError("Malformed listing clocks")
            v=d.set_index("open_time")[["open","high","low","close","volume","quote_volume"]]
            if not (np.isfinite(v.to_numpy()).all() and (v.low>0).all() and (v.high>=v[["open","low","close"]].max(axis=1)).all()
                    and (v.low<=v[["open","high","close"]].min(axis=1)).all() and (v.volume>=0).all() and (v.quote_volume>=0).all()):
                raise ValueError("Malformed listing prices or volume")
            frames.append(v)
    if not frames:
        return None
    df=pd.concat(frames).sort_index().reindex(clock)
    df=df.where((df.volume>0)&(df.quote_volume>0))
    first=df["open"].first_valid_index()
    if first is None or first>=int((pd.Timestamp(start,unit="ms")+pd.offsets.MonthBegin()).timestamp()*1000):
        return None
    carry=np.full(len(clock),np.nan)
    for m in funded:
        a=stamp(m+"-01")
        b=int((pd.Timestamp(a,unit="ms")+pd.offsets.MonthBegin()).timestamp()*1000)
        carry[(clock>=a)&(clock<b)]=0.
    settlements.sort()
    prior=None
    for t,rate,interval in settlements:
        at=int(round(t/FIVE)*FIVE)
        if abs(t-at)>60_000:
            raise ValueError("Unexpected settlement clock")
        if prior is None:
            carry[clock<at]=np.nan
        elif at>prior:
            carry[(clock>=prior)&(clock<at)]=np.nan
        if start<=at<limit:
            carry[(at-start)//FIVE]=rate*df.at[at,"open"]
        prior=at+int(interval)*HOUR
    if prior is None:
        carry[:]=np.nan
    else:
        carry[clock>=prior]=np.nan
    tape=SimpleNamespace(start=start,native={symbol:df[["open","high","low","close"]].to_numpy()},funding={symbol:carry})
    return int(first),df,tape,limit


def signals(symbol,first,frame,last):
    data=frame.loc[(frame.index>=first)&(frame.index<first+96*HOUR)]
    parts=data.groupby((data.index-first)//HOUR)
    hourly=parts.agg(dict(open="first",high="max",low="min",close="last",volume="sum",quote_volume="sum"))
    hourly=hourly.where(parts.open.count()==12)
    if len(hourly)<24 or hourly.iloc[:24].isna().any().any():
        return []
    opening=hourly.iloc[:6]
    vwap=opening.quote_volume.sum()/opening.volume.sum()
    upper,lower=hourly.high.iloc[:24].max(),hourly.low.iloc[:24].min()
    tr=pd.concat([hourly.high-hourly.low,(hourly.high-hourly.close.shift()).abs(),(hourly.low-hourly.close.shift()).abs()],axis=1).max(axis=1)
    atr=tr.rolling(12).mean().shift()
    chosen={}
    for i in range(24,len(hourly)):
        at=first+(i+1)*HOUR
        bar,prev=hourly.iloc[i],hourly.iloc[i-1]
        day=hourly.iloc[i-24:i]
        if at>=last or day.isna().any().any() or day.quote_volume.sum()<25e6 or bar.isna().any() or not np.isfinite(atr.iloc[i]):
            continue
        def add(rule,side,level,reference):
            if rule in chosen:
                return
            entry=float(bar.close)
            width=max(side*(entry-level),.02*entry)
            e=Offer(at,symbol,side,entry,float(width),0.,rule,"new_listing",at)
            plan=geometry(e,RULES[rule])
            if min(plan.stop,plan.target)>0:
                chosen[rule]=(e,float(reference))
        if prev.close<vwap and bar.high>=vwap and bar.close<vwap:
            add("inventory_rejection",-1,bar.high+.5*atr.iloc[i],vwap)
        if i>=25 and min(prev.close,bar.close)>upper:
            add("first_day_acceptance",1,upper-.5*atr.iloc[i],upper)
        elif i>=25 and max(prev.close,bar.close)<lower:
            add("first_day_acceptance",-1,lower+.5*atr.iloc[i],lower)
    return list(chosen.values())


def score(tape,frame,end,e):
    cfg=RULES[e.family]
    plan=geometry(e,cfg)
    arms={}
    for lag in (0,5,15):
        r=trade(tape,e,cfg,lag,end)
        if "gross_r" in r:
            if frame.at[r["filled_at"],"quote_volume"]<100_000:
                r=dict(status="entry_size_unobservable",until=r["until"],unfiltered=r)
            elif frame.at[r["until"]-FIVE,"quote_volume"]<100_000:
                r=dict(status="exit_size_unobservable",until=r["until"],unfiltered=r)
            elif r["until"]>=end:
                r=dict(status="open_at_cutoff",until=end)
        arms[str(lag)]=r
    return dict(family=e.family,symbol=e.symbol,side=e.side,at=e.at,price=e.entry,entry_min=e.entry-.35*plan.width,
                entry_max=e.entry+.35*plan.width,stop=plan.stop,target=plan.target,deadline=e.at+cfg["hours"]*HOUR,arrivals=arms)


def run(store,stage):
    name=f"issue-{stage}-inputs.json"
    src=read_json(HERE/name)
    if src["catalog_sha256"]!=checksum(HERE/"issue-catalog.json") or src["protocol_sha256"]!=checksum(HERE/"NEW-EDGES.md"):
        raise ValueError("Changed new-contract inputs")
    begin,end=PERIODS[stage]
    first_day,last_day=begin+"-01",end+"-01"
    cutoff=stamp(last_day)
    allowed=set(RULES) if stage=="development" else set(book("issue-development.json.gz")["advance"])
    catalog=[]
    events=[]
    for r in src["first_observed"]:
        symbol=r["symbol"]
        result=market(store,symbol,src["objects"],r["month"],cutoff)
        if result is None:
            catalog.append(dict(symbol=symbol,status="missing_first_trades"))
            continue
        first,df,tape,limit=result
        if first==stamp(r["month"]+"-01"):
            catalog.append(dict(symbol=symbol,status="ambiguous_month_open"))
            continue
        found=signals(symbol,first,df,limit)
        catalog.append(dict(symbol=symbol,status="evaluated",first_trade_at=first))
        for offer,reference in found:
            if offer.family in allowed:
                events.append(dict(**score(tape,df,limit,offer),first_trade_at=first,opening_level=reference))
    calendar=calendars(first_day,last_day)
    stats={}
    for family in sorted(allowed):
        rows=[x for x in events if x["family"]==family]
        arms={}
        for lag in (0,5,15):
            for bps in (15,30):
                net=[]
                monthly={d[:7]:0. for d in calendar}
                for e in rows:
                    a=e["arrivals"][str(lag)]
                    if "gross_r" not in a:
                        continue
                    value=a["gross_r"]-a["funding_r"]-bps/10000*a["side_notional_r"]
                    net.append((a["until"],e["symbol"],value))
                    month=local_day(a["until"])[:7]
                    monthly[month]=monthly.get(month,0.)+value
                v=[n for _,_,n in sorted(net)]
                states=Counter(e["arrivals"][str(lag)]["status"] for e in rows)
                arms[f"{lag}m/{bps}bps"]=dict(**result_stats(v),**realized_risk(v),monthly_r=monthly,
                     completed_per_day=len(v)/len(calendar),signals_per_day=len(rows)/len(calendar),statuses=dict(states))
        stats[family]=arms
    advance=[f for f,a in stats.items() if (a["15m/30bps"]["profit_factor"] or 0)>=1.5 and a["15m/30bps"]["expectancy_r"]>0]
    receipt=dict(inputs_sha256=checksum(HERE/name),catalog=catalog,events=events,stats=stats,advance=advance,transport_delivered=None)
    write_gz(HERE/f"issue-{stage}.json.gz",receipt)
    for f,arms in stats.items():
        r=arms["15m/30bps"]
        print(stage,f,{k:r[k] for k in ("completed","wins","profit_factor","expectancy_r","statuses")},flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage",choices=PERIODS)
    p.add_argument("--store",type=Path,required=True)
    a=p.parse_args()
    run(a.store.resolve(),a.stage)
