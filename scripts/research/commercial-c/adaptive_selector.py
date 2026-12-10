"""Causal regime, as-of training and eligibility for the frozen Mission C strategy universe."""
from collections import defaultdict
from dataclasses import dataclass
from itertools import groupby
from statistics import stdev
from math import sqrt

import numpy as np
import pandas as pd

from portfolio import select_events


@dataclass(frozen=True)
class Observation:
    identity: str
    at: int
    sleeve: str
    session: str
    trend: str
    volatility: str
    turns_toward: bool | None
    spread_r: float | None
    rule: str
    quality: float


@dataclass(frozen=True)
class Label:
    observation: Observation
    available_ms: int
    net_r: float


def regime_series(bars,gap_aware=False):
    mid=(bars.close+bars.ask_close)/2
    change=mid.diff()
    path=change.abs().rolling(16).sum()
    move=mid.diff(16)
    ratio=(move.abs()/path.where(path>0)).where(path!=0,0.)
    prior_bid=bars.close.shift()
    tr=pd.concat([bars.high-bars.low,(bars.high-prior_bid).abs(),(bars.low-prior_bid).abs()],axis=1
        ).max(axis=1).where(prior_bid.notna() & mid.notna())
    atr=tr.rolling(12).mean()
    if gap_aware:
        observed=atr.dropna()
        medians=observed.rolling(64).median()
        oldest=pd.Series(observed.index,index=observed.index).shift(63)
        scale=medians.reindex(atr.index).ffill().shift()
        age=atr.index.to_series()-oldest.reindex(atr.index).ffill().shift()
        scale=scale.where(age<=7*1440)
    else:
        scale=atr.shift().rolling(64).median()
    return pd.DataFrame(dict(efficiency=ratio,signed_move=move,change=change,vol_ratio=atr/scale.where(scale>0)))


def observation(e,regimes):
    bar_at=e["at"]//15*15
    r=regimes.loc[bar_at]
    side=e["side"]
    trend=("unknown" if not np.isfinite(r.efficiency) else "range" if r.efficiency<.35 else
           "aligned" if side*r.signed_move>0 else "opposed")
    vol="unknown" if not np.isfinite(r.vol_ratio) else "elevated" if r.vol_ratio>=1.5 else "ordinary"
    turn=bool(side*r.change>0) if np.isfinite(r.change) else None
    spread=e.get("spread")
    return Observation(e["identity"],e["at"],e["key"],e["session"],trend,vol,turn,
        spread/e["risk"] if spread is not None and np.isfinite(spread) else None,e["rule"],e["score"])


def resolved_label(o,event,hold):
    vals=[]
    end=(o.at+hold+1)*60000
    for k in ("5_stress","15_stress"):
        result=event["outcomes"][k]
        if "net_r" in result:
            vals.append(result["net_r"])
            bounds=result.get("exit_time_bounds_ms")
            if bounds:
                end=max(end,bounds[-1])
            if result.get("exit_at") is not None:
                end=max(end,(result["exit_at"]+1)*60000)
        elif result["state"] in ("invalid_before_arrival","outside_entry_zone"):
            vals.append(0.)
        else:
            return None
    return Label(o,int(end+86400000),sum(vals)/len(vals))


def estimate(o,labels,date_errors=False):
    now=o.at*60000
    sleeve_n=sleeve_r=cell_n=cell_r=session_n=session_r=0.
    last=None
    dates={"cell":defaultdict(list),"sleeve":defaultdict(list)} if date_errors else None
    for label in labels:
        a=label.observation
        age=o.at-a.at
        if a.sleeve!=o.sleeve or not 0<age<=90*1440 or label.available_ms>=now:
            continue
        weight=2**(-age/(35*1440))
        value=weight*label.net_r
        sleeve_n+=weight
        sleeve_r+=value
        if dates is not None:
            dates["sleeve"][(a.at+180)//1440].append(label.net_r)
        if a.trend==o.trend and a.volatility==o.volatility:
            if dates is not None:
                dates["cell"][(a.at+180)//1440].append(label.net_r)
            cell_n+=weight
            cell_r+=value
        if a.session==o.session:
            session_n+=weight
            session_r+=value
        last=max(last or 0,label.available_ms)
    base=sleeve_r/(sleeve_n+20)
    cell=(cell_r+16*base)/(cell_n+16)
    session=(session_r+16*base)/(session_n+16)
    result=dict(sleeve=base,conditional=.6*cell+.4*session,support=sleeve_n,cell_support=cell_n,
                session_support=session_n,latest_label_ms=last)
    if dates is not None:
        for name,groups in dates.items():
            means=[sum(values)/len(values) for values in groups.values()]
            result[name+"_days"]=len(means)
            result[name+"_se"]=stdev(means)/sqrt(len(means)) if len(means)>=2 else None
    return result


def economic_gate(o):
    if o.spread_r is not None and o.spread_r>.10:
        return False
    if "unknown" in (o.trend,o.volatility) or o.turns_toward is None:
        return True
    if o.rule=="pullback":
        return o.trend=="aligned"
    return (o.trend=="range" or (o.trend=="opposed" and o.turns_toward)) and (o.volatility!="elevated" or o.turns_toward)


def select(rows,features,estimates,policy,fixed):
    held,allowed=[],[]
    ranked=policy in ("rank_only","adaptive","sleeve_only","cautious","cautious_sleeve")
    for event in rows:
        i=event["identity"]
        o=features[i]
        fit=estimates[i]
        use_sleeve=policy in ("sleeve_only","cautious_sleeve")
        score=fit["sleeve" if use_sleeve else "conditional"] if fit["support"]>=12 else 0.
        reason=None
        if policy=="three_gold" and event["symbol"]!="XAUUSD":
            reason="static_gold_only"
        elif policy=="fixed_subset" and o.sleeve not in fixed:
            reason="static_subset"
        elif policy=="regime_gate" and not economic_gate(o):
            reason="regime_or_spread"
        elif policy in ("eligibility_only","adaptive","sleeve_only") and fit["support"]>=12 and score<=0:
            reason="nonpositive_estimate"
        elif policy in ("cautious","cautious_sleeve","cautious_eligibility") and fit["support"]>=12:
            group="sleeve" if use_sleeve else "cell"
            if fit[group+"_days"]>=8 and score+1.645*fit[group+"_se"]<0:
                reason="negative_upper_estimate"
        if reason:
            held.append(dict(id=i,at=o.at,reason=reason))
        else:
            allowed.append((event,score))
    offers=[]
    for _,group in groupby(sorted(allowed,key=lambda z:z[0]["at"]),key=lambda z:z[0]["at"]):
        batch=list(group)
        if ranked:
            batch.sort(key=lambda z:(-z[1],-z[0]["score"],z[0]["identity"]))
        for rank,(e,_) in enumerate(batch):
            offers.append(dict(e,score=-float(rank)) if ranked else e)
    kept,rejected=select_events(offers)
    return [e["identity"] for e in kept],held,rejected
