"""Recover the full frozen channel on the separately registered June and August blocks."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json

import numpy as np

from market import Panel, PERIODS, SYMBOLS
from paper import Replay
from portfolio import event_id, select_events
from position_build import BLOCKS
from quotes import CACHE,HERE,OUT,atomic_json,checksum,claim_usage,month_bounds,prepare,records
from session_study import REPORT,SCENARIOS
from study import compressed,fingerprint,get_entries
from ticks import merge_ranges,read_ticks


def run(phase):
    month,start,end=BLOCKS[phase]
    PERIODS[phase]=([month],start,end)
    symbols=[s for s in SYMBOLS if s!="XAGUSD"]
    for market in ("fx","gold"):
        claim_usage(CACHE,market,*month_bounds(month),"development","Mission-C")
    path=REPORT/f"adaptive-{phase}-inputs.json"
    saved=json.loads(path.read_text()) if path.exists() else {}
    gold=json.loads((REPORT/f"position-{phase}-inputs.json").read_text())["dealer"]
    committed={("XAUUSD",month):gold,**{(s,month):r for s,r in saved.items()}}
    pins={u:r["sha256"] for r in records() if r["venue"]=="Exness Raw Spread" and r["hash_unit"]=="archive" for u in r["urls"]}
    with ThreadPoolExecutor(max_workers=3) as pool:
        source={r["symbol"]:r for r in pool.map(lambda s:prepare((s,month),pins,committed),symbols)}
    if saved and saved!=source:
        raise ValueError("Full-channel inputs changed")
    atomic_json(path,source)
    panel=Panel(phase,symbols=symbols)
    replay=Replay(panel)
    configs={fingerprint(c)[:12]:c for c in json.loads((OUT/"frozen.json").read_text())}
    all_events,funnels=[],{}
    for key,cfg in configs.items():
        rows,funnels[key]=get_entries(replay,cfg)
        for e in rows:
            all_events.append(dict(e,key=key,identity=event_id(cfg,e)))
    for symbol in sorted({e["symbol"] for e in all_events}):
        group=[e for e in all_events if e["symbol"]==symbol]
        ticks=read_ticks(symbol,merge_ranges(group,configs),source[symbol])
        for e in group:
            cfg=configs[e["key"]]
            left,right=ticks[:,0].searchsorted([e["at"]*60000,(e["at"]+cfg["hold"]+1)*60000])
            times,bid,ask=ticks[left:right].T
            replay.times[symbol]=(times//60000).astype("int64")
            replay.values[symbol]=np.column_stack((bid,bid,bid,bid,ask,ask,ask,ask,np.ones(len(times)),times,times))
            e["outcomes"]={k:replay.trade(e,cfg,d,s,True) for k,d,s in SCENARIOS}
    kept,rejected=select_events(all_events)
    receipt=REPORT/f"adaptive-{phase}-channel.json.gz"
    compressed(receipt,dict(events=all_events,selected=[e["identity"] for e in kept],rejected=rejected,funnel=funnels,
          dates=panel.daily,coverage=panel.coverage,inputs_sha256=checksum(path),protocol=checksum(REPORT/"ADAPTIVE-REPLICATION.md"),
          code={n:checksum(HERE/n) for n in ("adaptive_blocks.py","market.py","paper.py","generation.py","quotes.py","study.py","ticks.py","portfolio.py")}))
    print(phase,"confirmed",len(all_events),"static selected",len(kept),flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("phase",choices=BLOCKS)
    run(p.parse_args().phase)
