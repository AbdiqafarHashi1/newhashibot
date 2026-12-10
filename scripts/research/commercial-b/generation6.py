"""Causal, pooled calibration of previously weak and positive hourly entry mechanisms."""
from collections import Counter
from dataclasses import replace
from math import log
import numpy as np

import generation2
from panel import DAY, HOUR, stamp
from strategies import mechanisms as hourly
from subscriber import trade

PARENTS=("peer_acceptance","range_sweep","prior_day_retest","funding_squeeze","breadth_turn")
CALENDARS=("2025-07-01","2025-08-01","2025-09-01")
FAMILIES={"pooled_control":0., "pooled_calibrated_55":.55,"pooled_calibrated_65":.65}
def candidates():
    return [dict(family=f,width=w,target=r,hours=24) for f in FAMILIES for w in (2.5,4.) for r in (.75,1.25,2.)]


def fit(x,y,w):
    if len(y)<200 or len(set(y))<2:
        return None
    x,y,w=np.asarray(x),np.asarray(y),np.asarray(w)
    w=w/w.mean()
    center=np.average(x,axis=0,weights=w)
    scale=np.sqrt(np.average((x-center)**2,axis=0,weights=w)).clip(.01)
    z=np.column_stack([np.ones(len(y)),np.clip((x-center)/scale,-5,5)])
    coef=np.zeros(z.shape[1])
    penalty=np.diag([0.]+[10.]*(len(coef)-1))
    for _ in range(12):
        prob=1/(1+np.exp(-np.clip(z@coef,-25,25)))
        h=z.T@((w*prob*(1-prob))[:,None]*z)+penalty
        coef-=np.linalg.solve(h,z.T@(w*(prob-y))+penalty@coef)
    return center,scale,coef


def mechanisms(tape):
    rules={**hourly(tape),**generation2.mechanisms(tape)}
    events={}
    for family in PARENTS:
        for side in (1,-1):
            for event in rules[family,side][1]:
                # Same asset-side-close is one training example. Parent order is frozen.
                events.setdefault((event.at,event.symbol,side),event)
    events=sorted(events.values(),key=lambda e:(e.at,e.symbol,e.side))
    h=tape.hours
    c=h["close"]; flow=2*h["taker_buy_quote_volume"]/h["quote_volume"]-1
    volume=h["quote_volume"]/h["quote_volume"].shift().rolling(24).median()
    r24=c/c.shift(24)-1
    btc6=c["BTCUSDT"]/c["BTCUSDT"].shift(6)-1
    vectors=[]
    for e in events:
        row=[e.side, e.priority, log(max(.0001,e.atr/e.entry)),e.side*btc6.at[e.at],
             e.side*(r24.at[e.at,e.symbol]-r24.at[e.at,"BTCUSDT"]),e.side*flow.at[e.at,e.symbol],
             log(max(.01,volume.at[e.at,e.symbol])),tape.turnover_rank.at[e.at,e.symbol]/25,
             *[float(f==e.family) for f in PARENTS[:-1]]]
        vectors.append(np.asarray(row))
    cuts=[stamp(s) for s in CALENDARS]
    start=stamp("2025-06-02")
    # Label only development entries with their ENTIRE 24h horizon strictly before the final training boundary.
    y={}
    for i,e in enumerate(events):
        if np.isfinite(vectors[i]).all() and start<=e.watch_at and e.at+DAY<=cuts[-1]-DAY:
            t=trade(tape,e,dict(width=2.5,target=1.5,hours=24),15,cuts[-1])
            if "gross_r" in t:
                y[i]=float(t["gross_r"]-t["funding_r"]-.0015*t["side_notional_r"]>0)
    models=[]
    for cut in cuts:
        ix=[i for i in y if events[i].at+DAY<=cut-DAY]
        counts=Counter(events[i].at for i in ix)
        models.append(fit([vectors[i] for i in ix],[y[i] for i in ix],[1/counts[events[i].at] for i in ix]))
    template=rules[PARENTS[0],1][0]
    output={(family,side):(template.copy() & False,[]) for family in FAMILIES for side in (1,-1)}
    for i,e in enumerate(events):
        fold=np.searchsorted(cuts,e.watch_at,side="right")-1
        if fold<0 or models[fold] is None or not np.isfinite(vectors[i]).all():
            continue
        center,scale,coef=models[fold]
        score=coef[0]+np.clip((vectors[i]-center)/scale,-5,5)@coef[1:]
        p=1/(1+np.exp(-np.clip(score,-25,25)))
        for family,threshold in FAMILIES.items():
            if p>=threshold:
                watches,offers=output[family,e.side]
                # The model is evaluated at the completed parent confirmation. It is the
                # decision time, never an earlier published watch from the parent.
                watches.at[e.at,e.symbol]=True
                offers.append(replace(e,watch_at=e.at,family=family,priority=p if threshold else e.priority))
    return output
