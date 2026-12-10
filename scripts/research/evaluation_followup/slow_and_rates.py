"""Test long-horizon channel trends and trades triggered by public US real-rate shocks."""
import argparse
from collections import Counter
from datetime import date, datetime, timezone
from math import floor, sqrt
from pathlib import Path
from statistics import stdev

import numpy as np
import pandas as pd

from standalone_data import OUTPUT, PERIODS, Q, bars, manifest
from standalone import DAY, RISK, execute, score, true_range
from evaluation_replay import identity, market, packed, read_json
from data import atomic_json, checksum


def rate_direction(decision):
    obs=decision["rows"]
    now=datetime.fromtimestamp(decision["at"],timezone.utc).date()
    if len(obs)<66 or (now-date.fromisoformat(obs[-1][0])).days>6:
        return 0,None
    real=[r[1] for r in obs[-66:]]
    changes=np.diff(real)
    scale=stdev(changes[:-5])*sqrt(5.)
    if scale<=0:
        return 0,None
    delta=real[-1]-real[-6]
    nominal=obs[-1][2]-obs[-6][2]
    z=delta/scale
    qualifies=abs(z)>=1 and delta*nominal>0 and abs(nominal-delta)<=abs(delta)
    return (-1 if delta>0 else 1) if qualifies else 0, float(z)


def daily_state(tape, symbol):
    h=pd.DataFrame.from_dict(tape.trade[symbol],orient="index").sort_index()
    groups=h.groupby(h.index//DAY*DAY)
    daily=groups.agg(dict(o="first",h="max",l="min",c="last"))
    daily=daily[groups.size()==24]
    return pd.DataFrame(dict(upper=daily.h.rolling(55).max().shift(),lower=daily.l.rolling(55).min().shift(),
                             trail_long=daily.l.rolling(20).min().shift(),trail_short=daily.h.rolling(20).max().shift(),
                             atr20=true_range(daily,20).shift(),atr14=true_range(daily,14).shift()))


def crossings(panel, state, start, end):
    o=panel.index.to_numpy()
    d=state.reindex(o//DAY*DAY)
    c=panel.c.to_numpy()
    prev=panel.c.shift().to_numpy()
    hi,lo=d.upper.to_numpy(),d.lower.to_numpy()
    sides=np.select([(c>hi)&(prev<=hi),(c<lo)&(prev>=lo)],[1,-1],default=0)
    events=[]
    for i in np.flatnonzero((sides!=0)&(o+Q>=start)&(o+2*Q<end)):
        side=int(sides[i])
        events.append(dict(at=int(o[i])+Q,side=side,stop=float(c[i]-side*2*d.atr20.iloc[i]),
                           level=float(hi[i] if side==1 else lo[i])))
    return events


def trend_trade(event,symbol,rows,levels,tape,end,adverse):
    fee,slip,extra=(.00075,.001,.0005) if adverse else (.0006,.0005,0.)
    at=event["at"]+(Q if adverse else 0)
    side,stop=event["side"],event["stop"]
    opening=rows[at]["o"]
    entry=opening*(1+side*slip)
    if stop<=0 or side*(opening-stop)<=0:
        return "gap-past-stop"
    stopped=stop*(1-side*(slip+extra))
    risk=side*(entry-stopped)+fee*(entry+stopped)
    qty=min(RISK/risk,250000/entry)
    if adverse:
        lot={"BTCUSDT":.001,"ETHUSDT":.01,"BNBUSDT":.01,"SOLUSDT":.1}.get(symbol,1.)
        qty=floor(qty/lot)*lot
        if qty*entry<25:
            return "below-lot"
    carry=0.
    ratchets=[]
    for t in range(at,end,Q):
        b=rows[t]
        if t>at and t in tape.funding[symbol]:
            carry-=side*qty*tape.mark[symbol][t]["o"]*tape.funding[symbol][t][1]
        if t==at or t%DAY==0:
            bound=levels[t//DAY*DAY]["trail_long" if side==1 else "trail_short"]
            if side*(bound-stop)>0:
                stop=bound
                ratchets.append([t,stop])
        if side*(b["o"]-stop)<=0:
            raw,ended,reason=b["o"],t,"gap-stop"
        elif side*((b["l"] if side==1 else b["h"])-stop)<=0:
            raw,ended,reason=stop,t+Q,"stop"
        elif t+Q==end:
            raw,ended,reason=b["c"],end,"terminal-close"
        else:
            continue
        fill=raw*(1-side*(slip+(extra if reason.endswith("stop") else 0.)))
        gross=side*qty*(raw-opening)
        fees=fee*qty*(entry+fill)
        friction=qty*(abs(entry-opening)+abs(fill-raw))
        cash=gross-fees-friction+carry
        return dict(signal_at=event["at"],opened=at,ended=ended,symbol=symbol,side=side,entry=entry,exit=fill,
                    quantity=qty,stop=event["stop"],exit_stop=stop,ratchets=ratchets,reason=reason,
                    initial_risk=risk*qty,gross=gross,fees=fees,slippage=friction,funding=carry,cash=cash,net=cash/RISK)
    raise ValueError("Trend position did not settle")


def run(window):
    meta=manifest(window)
    tape,(start,_,end),archive_id=market(window)
    selections=read_json(OUTPUT/"slow-freeze.json")["transfer"] if window!="train" else {}
    rate_symbols=("BTCUSDT","ETHUSDT") if window=="train" else selections["real-rate"]
    yield_file=OUTPUT/f"{window}-yields.json.gz"
    decision_log=[]
    if rate_symbols:
        for record in read_json(yield_file)["decisions"]:
            side,z=rate_direction(record)
            decision_log.append(dict(at=record["at"],side=side,z=z,vintage=record["vintage"]))
    cells,signals={},{}
    for symbol in meta["symbols"]:
        trend=window=="train" or symbol in selections["channel-55"]
        if not trend and symbol not in rate_symbols:
            continue
        panel=bars(meta,symbol)
        rows=panel.to_dict("index")
        state=daily_state(tape,symbol)
        levels=state.to_dict("index")
        local={}
        if trend:
            local["channel-55"]=crossings(panel,state,start,end)
        if symbol in rate_symbols:
            local["real-rate"],local["matched-long"]=[],[]
            for d in decision_log:
                at=d["at"]
                if not d["side"]:
                    continue
                distance=2*levels[at//DAY*DAY]["atr14"]
                previous=rows[at-Q]["c"]
                for family,side in (("real-rate",d["side"]),("matched-long",1)):
                    local[family].append(dict(at=at,side=side,stop=previous-side*distance,end=at+7*DAY))
        for family,events in local.items():
            key=family+"/"+symbol
            signals[key]=events
            cells[key]={}
            for cost in ("base","adverse"):
                trades=[]
                blocked=Counter()
                available=start
                for e in events:
                    if e["at"]<available:
                        blocked["occupied"]+=1
                        continue
                    trade=(trend_trade(e,symbol,rows,levels,tape,end,cost=="adverse") if family=="channel-55"
                           else execute(e,symbol,rows,tape,cost=="adverse"))
                    if isinstance(trade,str):
                        blocked[trade]+=1
                        continue
                    trades.append(trade)
                    available=trade["ended"]
                cells[key][cost]=dict(trades=trades,skipped=dict(blocked),score=score(trades))
    pooled={}
    for family in ("channel-55","real-rate","matched-long"):
        matched=[v for k,v in cells.items() if k.split("/")[0]==family]
        if matched:
            pooled[family]={cost:score([t for v in matched for t in v[cost]["trades"]]) for cost in ("base","adverse")}
    src=[Path(__file__),Path(__file__).with_name("standalone.py"),Path(__file__).with_name("standalone_data.py"),
         OUTPUT/"SLOW_AND_RATES.md",OUTPUT/f"{window}-inputs.json"]
    if rate_symbols:
        src.extend([yield_file,Path(__file__).with_name("yield_vintages.py")])
    if window!="train":
        src.append(OUTPUT/"slow-freeze.json")
    ident=identity(src)
    ident["archive_inputs"]=archive_id
    path=OUTPUT/f"slow-{window}.json.gz"
    packed(path,dict(identity=ident,start=start,end=end,rate_decisions=decision_log,signals=signals,cells=cells,pooled=pooled))
    if window=="train":
        frozen={}
        for f in ("channel-55","real-rate"):
            whole=all(pooled[f][cost]["cash"]>0 for cost in ("base","adverse"))
            frozen[f]=[k.split("/")[1] for k,v in cells.items() if k.split("/")[0]==f and
                       (whole or all(v[c]["score"]["cash"]>0 for c in ("base","adverse")))]
        atomic_json(OUTPUT/"slow-freeze.json",dict(discovery_sha256=checksum(path),transfer=frozen))
    print(window,[(k,v["base"]["n"],round(float(v["base"]["net_r"]),2),round(float(v["adverse"]["net_r"]),2))
                  for k,v in pooled.items()],flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=PERIODS,required=True)
    run(parser.parse_args().window)
