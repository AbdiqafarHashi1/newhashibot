"""Screen a six-hour, liquid-market fixing reversal on a small commercial pilot first."""
import argparse
from collections import deque
from datetime import date, timedelta
from pathlib import Path
from statistics import median

import pandas as pd

from standalone_data import OUTPUT, Q, bars, manifest
from standalone import DAY, execute, score
from evaluation_replay import HOUR, identity, market, packed, read_json
from us_open import NY, sessions
from data import atomic_json, checksum

SYMBOLS = ("BTCUSDT","ETHUSDT")


def fixing_sessions(first, last):
    # The only pre-2024 warmup is December 2023.
    if first < "2024-01-01":
        d = date.fromisoformat(first)
        while d < date(2024,1,1):
            if d.weekday()<5 and d!=date(2023,12,25):
                yield int(pd.Timestamp(str(d)+" 16:00",tz=NY).timestamp())
            d += timedelta(days=1)
        first = "2024-01-01"
    for t in sessions(first,last):
        yield t+6*HOUR+2*Q


def signals(rows, times, start, end):
    history = deque(maxlen=15)
    events = []
    observed = 0
    for t in times:
        group = [rows[h] for h in range(t-HOUR,t,Q)]
        v = sum(b["quote"] for b in group)
        low, high = min(b["l"] for b in group), max(b["h"] for b in group)
        opening, close = group[0]["o"], group[-1]["c"]
        move = close/opening-1
        if start <= t and t+6*HOUR < end and len(history)==15:
            observed += 1
            side = -1 if move>0 else 1
            location = (close-low)/(high-low) if high>low else .5
            if abs(move)>.005 and v>median(history) and (location>=.8 if side<0 else location<=.2):
                events.append(dict(at=t,end=t+6*HOUR,side=side,stop=high*1.002 if side<0 else low*.998,
                                   volume=v,prior_median=median(history),move=move,location=location))
        history.append(v)
    return observed,events


def run(window):
    w = "train" if window=="pilot" else window
    meta = dict(manifest(w))
    if window=="pilot":
        meta["end_exclusive"] = "2025-03-01T00:00:00+00:00"
        meta["objects"] = [r for r in meta["objects"] if r["start"] < meta["end_exclusive"]]
    source = "fixing-pilot" if window=="train" else "fixing-train"
    selected = list(SYMBOLS) if window=="pilot" else read_json(OUTPUT/f"{source}-freeze.json")["transfer"]
    if not selected:
        raise ValueError("No contract met the preceding feasibility gate")
    tape,_,archive_id = market(w)
    start,end = (int(pd.Timestamp(meta[k]).timestamp()) for k in ("start","end_exclusive"))
    if window=="train":
        start = int(pd.Timestamp("2025-03-01",tz="UTC").timestamp())
    times = list(fixing_sessions(meta["warmup"][:10],meta["end_exclusive"][:10]))
    cells = {}
    for s in selected:
        rows = bars(meta,s).to_dict("index")
        count, events = signals(rows,times,start,end)
        costs = {}
        for cost in ("base","adverse"):
            trades, omitted = [],[]
            for e in events:
                trade = execute(e,s,rows,tape,cost=="adverse")
                if isinstance(trade,str):
                    omitted.append([e["at"],trade])
                    continue
                best = max(e["side"]*((rows[t]["h"] if e["side"]>0 else rows[t]["l"])-trade["entry"])
                           for t in range(trade["opened"],e["end"],Q))
                trade["hindsight_six_hour_excursion_r"] = max(0,best)*trade["quantity"]/250
                trades.append(trade)
            costs[cost] = dict(trades=trades,omitted=omitted,score=score(trades))
        cells[s] = dict(sessions=count,events=events,costs=costs)
    path = OUTPUT/f"fixing-{window}.json.gz"
    files = [Path(__file__),Path(__file__).with_name("standalone.py"),Path(__file__).with_name("us_open.py"),
             OUTPUT/"PRODUCT_FIT.md", OUTPUT/f"{w}-inputs.json"]
    if window!="pilot":
        files.append(OUTPUT/f"{source}-freeze.json")
    ident = identity(files)
    ident["archive_inputs"] = archive_id
    packed(path,dict(identity=ident,start=start,end=end,cells=cells))
    passed = [s for s,r in cells.items() if all(v["score"]["cash"]>0 and (window!="pilot" or len(v["trades"])>=6)
                                                for v in r["costs"].values())]
    if window in ("pilot","train"):
        atomic_json(OUTPUT/f"fixing-{window}-freeze.json",dict(discovery_sha256=checksum(path),transfer=passed))
    print(window, [(s,r["sessions"],len(r["events"]),[(c,round(x["score"]["net_r"],2)) for c,x in r["costs"].items()])
                   for s,r in cells.items()], flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--window",choices=("pilot","train","prior","internal"),required=True)
    run(p.parse_args().window)
