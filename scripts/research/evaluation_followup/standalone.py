"""Screen independent auction, spring/test and pre-FOMC trades in single-contract accounts."""
import argparse
from collections import Counter
from math import exp, floor, log, log1p
from pathlib import Path

import numpy as np
import pandas as pd

from standalone_data import OUTPUT, PERIODS, Q, SYMBOLS, bars, manifest
from evaluation_replay import HOUR, identity, market, packed, read_json
from data import atomic_json, checksum

DAY = 24*HOUR
RISK = 250.
GRID = log1p(.001)
FAMILIES = ("spring-test","value-return","value-migration","pre-fomc")


def aggregate(panel, step):
    grouped = panel.groupby(panel.index//step*step)
    result = grouped.agg(dict(o="first",h="max",l="min",c="last",v="sum",quote="sum"))
    return result[grouped.size()==step//Q]


def true_range(frame, length):
    prev = frame.c.shift()
    return pd.concat([frame.h-frame.l,(frame.h-prev).abs(),(frame.l-prev).abs()],axis=1).max(axis=1).rolling(length).mean()


def spring_tests(frame):
    step = 4*HOUR
    high, low, close, vol = (frame[k].to_numpy() for k in ("h","l","c","v"))
    atr = true_range(frame,14).to_numpy()
    clock = frame.index.to_numpy()
    events = {}
    for i in range(18,len(frame)):
        width = atr[i-1]
        bottom, top = min(low[i-18:i]), max(high[i-18:i])
        if top-bottom>6*width or not bottom<close[i]<top:
            continue
        down,up = low[i]<bottom,high[i]>top
        if down==up:
            continue
        side = 1 if down else -1
        edge,extreme,far = (bottom,low[i],top) if down else (top,high[i],bottom)
        if side*(edge-extreme)>.75*width:
            continue
        test = None
        for j in range(i+1,min(i+8,len(frame))):
            probe = low[j] if down else high[j]
            if side*(probe-extreme)<0:
                break
            if test is not None:
                if j>test+2:
                    break
                trigger = high[test] if down else low[test]
                if side*(close[j]-trigger)>0:
                    stop = extreme-side*.1*width
                    risk = side*(close[j]-stop)
                    if risk>0 and side*(far-close[j])>=risk:
                        at = int(clock[j])+step
                        e = dict(at=at,side=side,stop=stop,target=far,end=at+5*DAY,
                                 spring=int(clock[i])+step,test=int(clock[test])+step)
                        if at not in events:
                            events[at]=e
                        elif events[at] is not None and events[at]["side"]!=side:
                            events[at]=None
                    break
            elif j<=i+5 and 0<=side*(probe-extreme) and side*(probe-edge)<=.35*width and side*(close[j]-edge)>0 and vol[j]<vol[i]:
                test = j
            elif j>i+5:
                break
    return [e for _,e in sorted(events.items()) if e]


def value_area(high, low):
    first = np.floor(np.log(low)/GRID).astype(int)
    last = np.floor(np.log(high)/GRID).astype(int)
    lo = int(first.min())
    counts = np.zeros(int(last.max())-lo+2,dtype=int)
    np.add.at(counts,first-lo,1)
    np.add.at(counts,last-lo+1,-1)
    occupied = counts.cumsum()[:-1]
    center = log((max(high)+min(low))/2)/GRID-.5-lo
    mode = min(np.flatnonzero(occupied==occupied.max()),key=lambda i:(abs(i-center),i))
    left = right = int(mode)
    total = int(occupied[mode])
    required = .7*int(occupied.sum())
    while total<required:
        below = occupied[left-1] if left else -1
        above = occupied[right+1] if right+1<len(occupied) else -1
        if below>=above:
            left-=1
            total+=int(below)
        if above>=below:
            right+=1
            total+=int(above)
    return exp((lo+left)*GRID),exp((lo+mode+.5)*GRID),exp((lo+right+1)*GRID)


def auctions(frame):
    step = 2*Q
    atr = true_range(frame,48)
    result = {"value-return":[],"value-migration":[]}
    history = {}
    for day,session in frame.groupby(frame.index//DAY*DAY):
        if len(session)!=48:
            continue
        day = int(day)
        previous = history.get(day-DAY)
        older = history.get(day-2*DAY)
        history[day]=value_area(session.h.to_numpy(),session.l.to_numpy())
        if previous is None:
            continue
        lower,poc,upper = previous
        opening = session.o.iloc[0]
        outside = 1 if opening>upper else -1 if opening<lower else 0
        if not outside:
            continue
        migration = 0
        if older:
            a,_,b = older
            if lower>a and upper>b and poc>b:
                migration=1
            if lower<a and upper<b and poc<a:
                migration=-1
        seek_return,seek_trend = True,migration==outside
        minimum,maximum = opening,opening
        inside = 0
        for j,bar in enumerate(session.iloc[:24].itertuples()):
            at = int(bar.Index)+step
            minimum,maximum = min(minimum,bar.l),max(maximum,bar.h)
            inside = inside+1 if lower<=bar.c<=upper else 0
            if seek_return and j<12 and inside>=2:
                side = -outside
                stop = (minimum if side==1 else maximum)-side*.1*atr.at[bar.Index]
                target = upper if side==1 else lower
                risk = side*(bar.c-stop)
                if risk>0 and side*(target-bar.c)>=risk:
                    result["value-return"].append(dict(at=at,side=side,stop=stop,target=target,end=day+DAY))
                seek_return=False
            if seek_trend:
                side=outside
                edge=upper if side==1 else lower
                probe=bar.l if side==1 else bar.h
                if side*((minimum if side==1 else maximum)-poc)<=0:
                    seek_trend=False
                elif side*(probe-edge)<=0 and side*(bar.c-edge)>0:
                    result["value-migration"].append(dict(at=at,side=side,stop=poc,reward=2.,end=at+2*DAY))
                    seek_trend=False
    return result


def macro_events(panel, releases):
    daily = aggregate(panel,DAY)
    atr = true_range(daily,14)
    result = {"pre-fomc":[],"placebo":[]}
    for item in releases:
        for family,shift in (("pre-fomc",0),("placebo",7*DAY)):
            release = item["at"]-shift
            at = release-DAY
            prior_day = at//DAY*DAY-DAY
            if prior_day not in atr or at-Q not in panel.index or not np.isfinite(atr[prior_day]):
                continue
            stop = panel.at[at-Q,"c"]-1.5*atr[prior_day]
            result[family].append(dict(at=at,side=1,stop=stop,end=release-2*Q,event=item["date"]))
    return result


def execute(event, symbol, rows, tape, adverse):
    fee,slip,extra = (.00075,.001,.0005) if adverse else (.0006,.0005,0.)
    at,side,stop = event["at"]+(Q if adverse else 0),event["side"],event["stop"]
    opening = rows[at]["o"]
    entry = opening*(1+side*slip)
    if stop<=0 or side*(opening-stop)<=0:
        return "gap-past-stop"
    target = event.get("target")
    if "reward" in event:
        target = entry+event["reward"]*(entry-stop)
    if target is not None and (target<=0 or side*(target-entry)<=0):
        return "gap-past-target"
    stopped = stop*(1-side*(slip+extra))
    unit_risk = side*(entry-stopped)+fee*(entry+stopped)
    qty = min(RISK/unit_risk,250000/entry)
    if adverse:
        lot = {"BTCUSDT":.001,"ETHUSDT":.01,"BNBUSDT":.01,"SOLUSDT":.1}.get(symbol,1.)
        qty = floor(qty/lot)*lot
        if entry*qty<25:
            return "below-lot"
    carry = 0.
    for t in range(at,event["end"]+1,Q):
        b = rows[t]
        if t>at and t in tape.funding[symbol]:
            carry -= side*qty*tape.mark[symbol][t]["o"]*tape.funding[symbol][t][1]
        bad,good=(b["l"],b["h"]) if side==1 else (b["h"],b["l"])
        if side*(b["o"]-stop)<=0:
            raw,ended,reason=b["o"],t,"gap-stop"
        elif target is not None and side*(b["o"]-target)>=0:
            raw,ended,reason=target,t,"target"
        elif t==event["end"]:
            raw,ended,reason=b["o"],t,"time"
        elif side*(bad-stop)<=0:
            raw,ended,reason=stop,t+Q,"stop"
        elif target is not None and side*(good-target)>=0:
            raw,ended,reason=target,t+Q,"target"
        else:
            continue
        fill = raw*(1-side*(slip+(extra if reason.endswith("stop") else 0.)))
        gross = qty*side*(raw-opening)
        fees = fee*qty*(entry+fill)
        friction = qty*(abs(entry-opening)+abs(fill-raw))
        cash = gross-fees-friction+carry
        return dict(signal_at=event["at"],opened=at,ended=ended,symbol=symbol,side=side,quantity=qty,
                    entry=entry,exit=fill,stop=stop,target=target,reason=reason,initial_risk=qty*unit_risk,
                    gross=gross,fees=fees,slippage=friction,funding=carry,cash=cash,net=cash/RISK)
    raise AssertionError("Missing fixed exit")


def score(trades):
    net=sum(t["net"] for t in trades)
    losses=-sum(min(0,t["net"]) for t in trades)
    months=Counter()
    for t in trades:
        months[pd.Timestamp(t["ended"],unit="s",tz="UTC").strftime("%Y-%m")]+=t["net"]
    return dict(n=len(trades),net_r=net,cash=sum(t["cash"] for t in trades),gross=sum(t["gross"] for t in trades),
                fees=sum(t["fees"] for t in trades),slippage=sum(t["slippage"] for t in trades),
                funding=sum(t["funding"] for t in trades),wins=sum(1 for t in trades if t["cash"]>0),
                profit_factor=(net+losses)/losses if losses else None,months=dict(sorted(months.items())),
                without_best_month=net-max(months.values(),default=0.),
                long_r=sum(t["net"] for t in trades if t["side"]==1),short_r=sum(t["net"] for t in trades if t["side"]==-1))


def run(window):
    meta=manifest(window)
    tape, (start,_,end), archive_id=market(window)
    calendar_file=OUTPUT/f"{window}-fomc.json"
    meetings=read_json(calendar_file)["releases"]
    selections=read_json(OUTPUT/"freeze.json")["transfer"] if window!="train" else {}
    ledgers,proposals={},{}
    for symbol in meta["symbols"]:
        wanted=[f for f in FAMILIES if (window=="train" or symbol in selections.get(f,())) and
                (f!="pre-fomc" or symbol in ("BTCUSDT","ETHUSDT"))]
        if not wanted:
            continue
        panel=bars(meta,symbol)
        rows=panel.to_dict("index")
        choices={}
        if "spring-test" in wanted:
            choices["spring-test"]=spring_tests(aggregate(panel,4*HOUR))
        if any(f in wanted for f in ("value-return","value-migration")):
            choices.update({k:v for k,v in auctions(aggregate(panel,2*Q)).items() if k in wanted})
        if "pre-fomc" in wanted:
            choices.update(macro_events(panel,meetings))
        for family,all_events in choices.items():
            events=[e for e in all_events if start<=e["at"] and e["end"]<end]
            key=f"{family}/{symbol}"
            proposals[key]=events
            ledgers[key]={}
            for cost in ("base","adverse"):
                held_until=start
                trades=[]
                blocked=Counter()
                for event in events:
                    if event["at"]<held_until:
                        blocked["occupied"]+=1
                        continue
                    trade=execute(event,symbol,rows,tape,cost=="adverse")
                    if isinstance(trade,str):
                        blocked[trade]+=1
                        continue
                    held_until=trade["ended"]
                    trades.append(trade)
                ledgers[key][cost]=dict(trades=trades,skipped=dict(blocked),score=score(trades))
    pooled={}
    for family in [*FAMILIES,"placebo"]:
        cells=[v for k,v in ledgers.items() if k.split("/")[0]==family]
        if cells:
            pooled[family]={cost:score([t for cell in cells for t in cell[cost]["trades"]]) for cost in ("base","adverse")}
    sources=[Path(__file__),Path(__file__).with_name("standalone_data.py"),OUTPUT/"PROTOCOL.md",OUTPUT/f"{window}-inputs.json",calendar_file]
    if window!="train":
        sources.append(OUTPUT/"freeze.json")
    context=identity(sources)
    context["archive_inputs"]=archive_id
    dst=OUTPUT/f"{window}.json.gz"
    packed(dst,dict(identity=context,start=start,end=end,signals=proposals,cells=ledgers,pooled=pooled))
    if window=="train":
        frozen={}
        for f in FAMILIES:
            positive_family=all(pooled[f][cost]["cash"]>0 for cost in ("base","adverse"))
            frozen[f]=[k.split("/")[1] for k,v in ledgers.items() if k.split("/")[0]==f and
                       (positive_family or all(v[c]["score"]["cash"]>0 for c in ("base","adverse")))]
        atomic_json(OUTPUT/"freeze.json",dict(discovery_sha256=checksum(dst),transfer=frozen))
    print(window,[(k,v["base"]["n"],round(v["base"]["net_r"],2),round(v["adverse"]["net_r"],2)) for k,v in pooled.items()])


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=PERIODS,required=True)
    run(parser.parse_args().window)
