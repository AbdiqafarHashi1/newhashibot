"""Screen intrinsic price columns, advance/decline thrusts and volume-clock breakouts."""
import argparse
from bisect import bisect_right
from collections import Counter
from math import exp, log1p
from pathlib import Path

import numpy as np
import pandas as pd

from standalone_data import OUTPUT, PERIODS, Q, bars, manifest
from standalone import DAY, execute, score
from slow_and_rates import daily_state
from evaluation_replay import identity, market, packed, read_json
from data import atomic_json, checksum
from volume_clock import breakout, inputs as volume_inputs, minutes

FAMILIES=("point-figure","breadth-thrust","flow-range")
BOX=log1p(.01)


def column_breaks(clock,boxes):
    previous={1:[], -1:[]}
    direction=0
    extreme=int(boxes[0])
    out=[]
    for opened,x in zip(clock[1:],boxes[1:],strict=True):
        x=int(x)
        if not direction:
            if abs(x-extreme)>=3:
                direction=1 if x>extreme else -1
                extreme=x
            continue
        old=extreme
        if direction*(x-extreme)<=-3:
            previous[direction].append(extreme)
            direction=-direction
            extreme=x
        elif direction*(x-extreme)>0:
            extreme=x
        else:
            continue
        highs=previous[direction]
        if not highs or direction*(old-highs[-1])>0 or direction*(extreme-highs[-1])<=0:
            continue
        out.append(dict(at=int(opened)+Q,side=direction,triple=len(highs)>=2 and highs[-2]==highs[-1],
                        line=highs[-1],box=extreme,stop=exp(BOX*(previous[-direction][-1]-direction))))
    return out


def point_figure(panel,start,end):
    breaks=column_breaks(panel.index.to_numpy(),np.floor(np.log(panel.c.to_numpy())/BOX))
    exits={s:[b["at"] for b in breaks if b["side"]==s] for s in (-1,1)}
    events=[]
    for br in breaks:
        at=br["at"]
        if not br["triple"] or not start<=at<end-Q:
            continue
        times=exits[-br["side"]]
        j=bisect_right(times,at)
        close=min(times[j] if j<len(times) else end-Q,end-Q)
        events.append(dict(br,end=close,exit_rule="opposite" if j<len(times) and times[j]<=end-Q else "terminal"))
    return events


def thrusts(tape):
    closes={}
    for s in tape.symbols:
        h=pd.DataFrame.from_dict(tape.trade[s],orient="index").sort_index()
        days=h.groupby(h.index//DAY*DAY)
        closes[s]=days.c.last().where(days.size()==24)
    prices=pd.DataFrame(closes).dropna()
    change=prices.diff().dropna()
    avg=(change>0).sum(axis=1).div(len(closes)).ewm(span=10,adjust=False,min_periods=10).mean()
    events=[]
    last_low=None
    before=None
    for t,value in avg.dropna().items():
        if value<.40:
            last_low=int(t)
        if before is not None and before<=.615<value and last_low is not None and t-last_low<=10*DAY:
            events.append(dict(at=int(t)+DAY,from_close=last_low+DAY,breadth=float(value)))
        before=value
    return events


def run(window):
    meta=manifest(window)
    tape,(start,_,end),archive_id=market(window)
    selections=read_json(OUTPUT/"clocks-freeze.json")["transfer"] if window!="train" else {}
    vintages=volume_inputs(window)
    thrust=thrusts(tape)
    cells,proposals,activity={},{},{}
    for symbol in meta["symbols"]:
        families=[f for f in FAMILIES if (window=="train" or symbol in selections[f]) and
                  (f!="breadth-thrust" or symbol in ("BTCUSDT","ETHUSDT")) and
                  (f!="flow-range" or symbol in ("BTCUSDT","ETHUSDT","SOLUSDT"))]
        if not families:
            continue
        panel=bars(meta,symbol)
        rows=panel.to_dict("index")
        ready={}
        if "point-figure" in families:
            ready["point-figure"]=point_figure(panel,start,end)
        if "breadth-thrust" in families:
            state=daily_state(tape,symbol).to_dict("index")
            ready["breadth-thrust"]=[dict(e,side=1,stop=rows[e["at"]-Q]["c"]-2*state[e["at"]]["atr14"],end=e["at"]+20*DAY)
                                      for e in thrust if start<=e["at"] and e["at"]+20*DAY<end]
        if "flow-range" in families:
            events,armed,count=breakout(minutes(vintages,symbol))
            ready["flow-range"]=[e for e in events if start<=e["at"] and e["end"]<end]
            activity[symbol]=dict(total_buckets_including_warmup=count,arms=[r for r in armed if start<=r["armed"]<end])
        for family,events in ready.items():
            key=family+"/"+symbol
            proposals[key]=events
            cells[key]={}
            for cost in ("base","adverse"):
                available=start
                trades=[]
                skipped=Counter()
                for e in events:
                    if e["at"]<available:
                        skipped["occupied"]+=1
                        continue
                    if e["at"]+(Q if cost=="adverse" else 0)>=e["end"]:
                        skipped["expired-before-fill"]+=1
                        continue
                    result=execute(e,symbol,rows,tape,cost=="adverse")
                    if isinstance(result,str):
                        skipped[result]+=1
                        continue
                    available=result["ended"]
                    trades.append(result)
                cells[key][cost]=dict(trades=trades,skipped=dict(skipped),score=score(trades))
    pooled={}
    for f in FAMILIES:
        group=[v for k,v in cells.items() if k.startswith(f+"/")]
        if group:
            pooled[f]={cost:score([t for v in group for t in v[cost]["trades"]]) for cost in ("base","adverse")}
    src=[Path(__file__),Path(__file__).with_name("standalone.py"),Path(__file__).with_name("standalone_data.py"),
         Path(__file__).with_name("volume_clock.py"),Path(__file__).with_name("dated_contracts.py"),
         Path(__file__).with_name("slow_and_rates.py"),OUTPUT/"EVENT_CLOCKS.md",OUTPUT/f"{window}-inputs.json",
         OUTPUT/f"volume-{window}-inputs.json"]
    if window!="train":
        src.append(OUTPUT/"clocks-freeze.json")
    ident=identity(src)
    ident["archive_inputs"]=archive_id
    path=OUTPUT/f"clocks-{window}.json.gz"
    packed(path,dict(identity=ident,start=start,end=end,activity=activity,signals=proposals,cells=cells,pooled=pooled))
    if window=="train":
        freeze={}
        for f in FAMILIES:
            whole=all(pooled[f][c]["cash"]>0 for c in ("base","adverse"))
            freeze[f]=[k.split("/")[1] for k,v in cells.items() if k.startswith(f+"/") and
                       (whole or all(v[c]["score"]["cash"]>0 for c in ("base","adverse")))]
        atomic_json(OUTPUT/"clocks-freeze.json",dict(discovery_sha256=checksum(path),transfer=freeze))
    print(window,[(f,v["base"]["n"],round(float(v["base"]["net_r"]),2),round(float(v["adverse"]["net_r"]),2))
                  for f,v in pooled.items()],flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=PERIODS,required=True)
    run(parser.parse_args().window)
