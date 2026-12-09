"""July source-transfer sensitivity using frozen entries and separately timestamped HistData spot quotes."""
from collections import Counter
import gzip
import json
import subprocess

import numpy as np

from bridge import export
from histdata_audit import tick_chunks
from market import PERIODS, Panel
from paper import stats
from portfolio import select_events
from quotes import CACHE, OUT, HERE, checksum, atomic_json
from score import score_period, freq, block_uncertainty, capital
from study import compressed, fingerprint
from ticks import main as ordered_replay

GOLD_REVERSALS={"cdc9c35a87f8","6518606e0b9a"}


def observe(bounds, chunk, seen):
    raw,bids,asks,sides,on_time=chunk
    ts,bid,ask,valid=raw[on_time],bids[on_time],asks[on_time],sides[on_time]
    if not len(ts):
        return
    index=ts.searchsorted(bounds,side="left")-1
    for n in np.flatnonzero(index>=0):
        i=index[n]
        if bounds[n]-ts[i]<=2000:
            seen[int(bounds[n])]=(int(ts[i]),float(bid[i]),float(ask[i]),bool(valid[i]))


def condition(e, seen):
    end=e["at"]*60000
    now=seen.get(end)
    past=seen.get(end-120000)
    if not now or not past or not (now[3] and past[3]):
        return dict(state="STALE_OR_ABSENT",previous=past,current=now)
    move=e["side"]*((now[1]+now[2])-(past[1]+past[2]))/2
    spread=now[2]-now[1]
    return dict(state="PASS" if move>spread else "INSUFFICIENT_SIGNED_MOVE",signed_move=move,spread=spread,
                previous=past,current=now)


def main():
    PERIODS["july"]=(["2026-07"],"2026-07-06","2026-08-01")
    meta=json.loads((OUT/"july-inputs.json").read_text())
    source=json.loads((OUT/"histdata-gold-july.json").read_text())["results"][0]
    src=export("july")
    subprocess.run(["node",str(HERE/"native.mjs"),str(src),str(CACHE/"native-july.json")],check=True)
    score_period("july")
    ordered_replay("july",meta["exness"])
    with gzip.open(OUT/"events-july.json.gz") as f:
        ledger=json.load(f)
    with gzip.open(OUT/"ticks-july.json.gz") as f:
        ticks=json.load(f)
    events=ledger["events"]
    for e in events:
        e["outcomes"]=ticks["outcomes"][e["identity"]]
    relevant=[e for e in events if e["key"] in GOLD_REVERSALS]
    bounds=np.array(sorted({e["at"]*60000-offset for e in relevant for offset in (0,120000)}))
    seen={}
    total=invalid=late=0
    for chunk in tick_chunks(source):
        total+=len(chunk[0])
        invalid+=int((~chunk[3]).sum())
        late+=int((~chunk[4]).sum())
        observe(bounds,chunk,seen)
    decisions={e["identity"]:condition(e,seen) for e in relevant}
    panel=Panel("july")
    def describe(candidates):
        rows,rejected=select_events(candidates)
        result=dict(confirmed=len(candidates),selected=freq(panel.daily,rows),grouping=Counter(r["reason"] for r in rejected),
                    ids=[e["identity"] for e in rows],scenarios={},blocks=block_uncertainty(panel.daily,rows),
                    cash=[capital(rows,v,risk,1) for v in (100,250,500,1000,2500,5000) for risk in (.005,.01)])
        for scenario in ("0","5","15","5_stress","15_stress"):
            outcomes=[e["outcomes"][scenario] for e in rows]
            filled=[e for e in rows if "net_r" in e["outcomes"][scenario]]
            result["scenarios"][scenario]=dict(**stats(outcomes),filled=freq(panel.daily,filled))
        result["days"]={day:dict(selected=sum(e["day"]==day for e in rows),
            outcomes=stats([e["outcomes"]["5"] for e in rows if e["day"]==day])) for day in panel.daily}
        return result
    def passed(e):
        return e["identity"] not in decisions or decisions[e["identity"]]["state"]=="PASS"
    arms={}
    for label,raw in (("original",events),("publisher_gate",[e for e in events if passed(e)])):
        arms[label]=describe(raw)
    standalone={key:{label:describe([e for e in relevant if e["key"]==key and (label=="original" or passed(e))])
        for label in ("original","publisher_gate")} for key in sorted(GOLD_REVERSALS)}
    coverage=[d for d in panel.daily if any(panel.coverage[s][d]!=120 for s in panel.quotes if s!="XAGUSD")]
    hashes={name:checksum(HERE/name) for name in ("july.py","histdata_audit.py","market.py","paper.py","portfolio.py","score.py","ticks.py")}
    identity=fingerprint(dict(code=hashes,data=checksum(OUT/"july-inputs.json"),second_source=source["archive_sha256"],
        events=checksum(OUT/"events-july.json.gz"),ticks=checksum(OUT/"ticks-july.json.gz"),
        frozen=checksum(OUT/"frozen.json"),utc=PERIODS["july"]))
    result=dict(trial=identity,period=PERIODS["july"],code=hashes,clock="fixed EST of HistData converted to UTC; strict prior observations within 2s",
        publisher="HistData Generic ASCII, liquidity provider unspecified",independent_dealer=None,
        history_sha256=source["archive_sha256"],histdata_ticks=total,invalid_histdata_quotes=invalid,late_ticks_excluded_from_features=late,
        incomplete_core_days=coverage,days=len(panel.daily),states=Counter(v["state"] for v in decisions.values()),
        by_strategy=standalone,arms=arms,conditional_quote_decisions=decisions)
    compressed(OUT/"july-publisher.json.gz",result)
    for label,v in arms.items():
        print(label,v["selected"],v["scenarios"]["5"],v["scenarios"]["15_stress"])
    print("Second source",result["states"],"incomplete",coverage)


if __name__=="__main__":
    main()

