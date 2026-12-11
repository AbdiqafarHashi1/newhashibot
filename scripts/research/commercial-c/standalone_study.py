"""Execute standalone sleeves on ordered quotes and audit their complete dated outcomes."""
import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from market import PERIODS, Panel
from paper import Replay
from payoff_portfolio import measure, paired_interval, pool
from portfolio import select_events
from quotes import CACHE, HERE, atomic_json, checksum, month_bounds
from score import block_uncertainty
from session_study import SCENARIOS, read_gz
from standalone_signals import carry_signals, curves, pin_signals, prior_days, range_signals
from standalone_sources import BLOCKS, REPORT, declared_days
from study import compressed
from ticks import merge_ranges, read_ticks


METHODS = {
    "range": ("EURUSD","GBPUSD","USDJPY","XAUUSD"),
    "carry": ("AUDJPY","USDJPY"),
    "options": ("EURUSD",),
}
PAIRS = {
    "fx_nr7":"fx_wr7_control", "gold_nr7":"gold_wr7_control",
    "carry_curve":"carry_mirror_control", "option_pin":"option_mirror_control",
}


def ordered_price(panel, all_events, dealer):
    replay=Replay(panel)
    configs={e["key"]:{"hold":e["hold"]} for e in all_events}
    loaded={}
    for symbol in sorted({e["symbol"] for e in all_events}):
        group=[e for e in all_events if e["symbol"]==symbol]
        ranges=merge_ranges(group,configs)
        parts=[]
        for month in panel.months:
            a,b=[pd.Timestamp(t).value//1_000_000 for t in month_bounds(month)]
            if np.any((ranges[::2]<b)&(ranges[1::2]>a)):
                parts.append(read_ticks(symbol,ranges,dealer[symbol+"-"+month]))
        ticks=np.concatenate(parts) if parts else np.empty((0, 3))
        loaded[symbol]=len(ticks)
        for e in group:
            begin,end=ticks[:,0].searchsorted([e["at"]*60000,(e["at"]+e["hold"]+1)*60000])
            times,bid,ask=ticks[begin:end].T
            replay.times[symbol]=(times//60000).astype("int64")
            replay.values[symbol]=np.column_stack((bid,bid,bid,bid,ask,ask,ask,ask,np.ones(len(times)),times,times))
            e["outcomes"]={k:replay.trade(e,e,d,s,True) for k,d,s in SCENARIOS}
    return loaded


def run(phase, method):
    months,start,end,_=BLOCKS[phase]
    PERIODS[phase]=(list(months),start,end)
    source=REPORT/f"{phase}-dealer-inputs.json"
    manifest=json.loads(source.read_text())
    pins={str(source):checksum(source),str(REPORT/"PROTOCOL.md"):checksum(REPORT/"PROTOCOL.md")}
    needed=METHODS[method]
    available=[s for s in needed if all("archive_sha256" in manifest.get(s+"-"+m,{}) for m in months)]
    for s in available:
        for m in months:
            record=manifest[s+"-"+m]
            local=json.loads((CACHE/"quotes"/(s+"-"+m+".json")).read_text())
            if any(local[k]!=record[k] for k in ("symbol","month","rows_sha256","archive_sha256")):
                raise ValueError("Dealer manifest changed")
    panel=Panel(phase,symbols=available)
    history={s:prior_days(panel.quotes[s]) for s in available}
    arms,funnels,observations={},{},[]
    if method=="range":
        for s in available:
            rows,funnels[s]=range_signals(panel,s,history[s])
            for name,events in rows.items():
                arms.setdefault(name,[]).extend(events)
    elif set(needed)<=set(available):
        if method=="carry":
            arms,funnels=carry_signals(panel,history["AUDJPY"],curves(phase))
            extra=REPORT/f"{phase}-curve-inputs.json"
        else:
            arms,funnels,observations=pin_signals(panel,history["EURUSD"],phase)
            extra=REPORT/f"{phase}-options-inputs.json"
        pins[str(extra)]=checksum(extra)
    events=[e for rows in arms.values() for e in rows]
    if len({e["identity"] for e in events})!=len(events):
        raise ValueError("Duplicate standalone confirmation")
    counts=ordered_price(panel,events,manifest)
    sources=("standalone_signals.py","standalone_sources.py","standalone_study.py","market.py","paper.py","ticks.py",
             "portfolio.py","payoff_audit.py","payoff_portfolio.py","score.py","quotes.py")
    result={"phase":phase,"method":method,"dates":panel.daily,"source_hashes":pins,
            "code":{n:checksum(HERE/n) for n in sources}, "missing_dealer_symbols":sorted(set(needed)-set(available)),
            "funnels":funnels,"dated_option_watches":observations,"ordered_updates_in_requested_paths":counts,"arms":arms}
    compressed(REPORT/f"{phase}-{method}-paths.json.gz",result)
    print(phase,method,[(name,len(rows)) for name,rows in arms.items()],counts,flush=True)


def reports(phases, methods, persist=True, prefix="standalone"):
    collections,details,ids,pins={},{},{},{}
    for phase in phases:
        dates=declared_days(phase)
        details[phase],ids[phase]={},{}
        for method in methods:
            path=REPORT/f"{phase}-{method}-paths.json.gz"
            ledger=read_gz(path)
            assert ledger["dates"]==dates
            pins[str(path)]=checksum(path)
            arms=dict(ledger["arms"])
            if method=="range":
                # Each declared FX instrument also stands on its own, without portfolio arbitration across pairs.
                for rule in ("fx_nr7","fx_wr7_control"):
                    for symbol in ("EURUSD","GBPUSD","USDJPY"):
                        if symbol not in ledger["missing_dealer_symbols"]:
                            arms[rule+"_"+symbol]=[e for e in arms.get(rule,[]) if e["symbol"]==symbol]
            for name,rows in arms.items():
                kept,_=select_events(rows)
                ids[phase][name]=[e["identity"] for e in kept]
                collections.setdefault(name,{})[phase]=(dates,kept)
                details[phase][name]=measure(kept,dates)
                details[phase][name]["base_5day_block_95"]=block_uncertainty(dates,kept)["5"]
    paired=dict(PAIRS)
    for symbol in ("EURUSD","GBPUSD","USDJPY"):
        paired["fx_nr7_"+symbol]="fx_wr7_control_"+symbol
    result={"sources_sha256":pins,"blocks":details,"selected_ids":ids,"pooled":{},"paired_controls":{},"dispositions":{}}
    for name,blocks in collections.items():
        result["pooled"][name]=pool(list(blocks.values()))
        r=result["pooled"][name]
        if name not in paired or paired[name] not in collections:
            continue
        controls=collections[paired[name]]
        common=[(d,rows,controls[p][1]) for p,(d,rows) in blocks.items() if p in controls]
        result["paired_controls"][name]={k:paired_interval(common,k) for k in ("5","5_stress","15_stress")}
        stressed_both=(set(blocks)==set(phases) and all(details[p][name]["scenarios"][k]["net_r"]>0
                      for p in phases for k in ("5_stress","15_stress")))
        passes=stressed_both and r["economic_pass"]
        result["dispositions"][name]={"positive_stress_each_block":stressed_both,"advances":passes,
            "sparse":r["scenarios"]["5"]["completed"]<30,"economic_evidence_only":True}
    if persist:
        atomic_json(REPORT/f"{prefix}-results.json",result)
    return result


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("stage",choices=("price","grade"))
    p.add_argument("--phase",choices=BLOCKS)
    p.add_argument("--method",choices=METHODS)
    args=p.parse_args()
    if args.stage=="price":
        if not args.phase or not args.method:
            p.error("price needs --phase and --method")
        run(args.phase,args.method)
    else:
        r=reports(("autumn","winter"),METHODS)
        for name,decision in r["dispositions"].items():
            s=r["pooled"][name]["scenarios"]
            print(name,s["5"]["wins"],s["5"]["completed"],s["5"]["profit_factor"],
                  s["5_stress"]["net_r"],s["15_stress"]["net_r"],decision)
