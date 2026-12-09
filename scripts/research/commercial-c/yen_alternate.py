"""Re-evaluate the unchanged yen entry mathematics using the other publisher's own strict bars and quotes."""
import json
import subprocess
from types import SimpleNamespace
import numpy as np
import pandas as pd

from histdata_audit import tick_chunks
from market import Panel, aggregate
from paper import Replay, stats
from quotes import CACHE, HERE, OUT, COLUMNS, atomic_json, checksum


def load_histdata(records):
    parts=[]
    for r in records:
        for times,bid,ask,valid,on_time in tick_chunks(r):
            keep=valid&on_time
            parts.append(np.column_stack((times[keep],bid[keep],ask[keep])))
    return np.concatenate(parts)


def minutes(ticks):
    t,b,a=ticks.T
    key=(t//60000).astype("int64")
    first=np.r_[0,np.flatnonzero(np.diff(key))+1]
    last=np.r_[first[1:]-1,len(t)-1]
    return pd.DataFrame(np.column_stack((b[first],np.maximum.reduceat(b,first),np.minimum.reduceat(b,first),b[last],
        a[first],np.maximum.reduceat(a,first),np.minimum.reduceat(a,first),a[last],
        last-first+1,t[first],t[last])),index=key[first],columns=COLUMNS)


def main():
    records=json.loads((OUT/"histdata-yen-rollovers.json").read_text())["results"]
    ticks=load_histdata(records)
    panel=Panel("discovery")
    other=minutes(ticks)
    names=("HISTDATA_GENERIC_ASCII_BID_ASK","EXNESS_BROKER_BID_ASK")
    series={}
    for name,frame in zip(names,(other,panel.quotes["USDJPY"])):
        hourly=aggregate(frame,60)
        series[name]=[[int(t-60),*row[:9]] for t,row in zip(hourly.index,hourly.to_numpy())]
    src=CACHE/"yen-independent-bars.json"
    src.write_text(json.dumps(dict(start=int(panel.start),end=int(panel.end),data=series),allow_nan=False))
    dest=CACHE/"yen-independent-events.json"
    subprocess.run(["node",str(HERE/"yen-band.mjs"),str(src),str(dest)],check=True)
    controls=json.loads(dest.read_text())
    times,bid,ask=ticks.T
    qtime=other.index.to_numpy()
    qask=other.ask_close.to_numpy()
    def conversion(currency, at):
        idx=qtime.searchsorted(at)-1
        return qask[idx] if idx>=0 and at-qtime[idx]<=5 else np.nan
    rep=Replay.__new__(Replay)
    rep.panel=SimpleNamespace(end=panel.end)
    rep.fx=conversion
    results={k:[] for k in ("0","5","15","5_stress","15_stress")}
    for e in controls[names[0]]["events"]:
        lo,hi=times.searchsorted([e["at"]*60000,(e["at"]+2881)*60000])
        t,b,a=times[lo:hi],bid[lo:hi],ask[lo:hi]
        rep.times={"USDJPY":(t//60000).astype("int64")}
        rep.values={"USDJPY":np.column_stack((b,b,b,b,a,a,a,a,np.ones(len(t)),t,t))}
        e["outcomes"]={}
        for k in results:
            o=rep.trade(e,dict(hold=2880,target=5),int(k.split("_")[0]),"stress" in k,True)
            results[k].append(o)
            e["outcomes"][k]=o
    atomic_json(OUT/"yen-alternate-control.json",dict(
        source="HistData Generic ASCII BID/ASK. Feed is not a trading account. Named underlying broker unverified.",
        original_sources={r["member"]:r["archive_sha256"] for r in records},
        scope="One observed quote in each of twelve 5m components for H1. Both feeds reset the 100-hour prefix on any elapsed-hour hole, weekends included. No inferred closures.",
        execution="HistData-only ordered quotes, fixed reference BID close, exact source ATR(14) Wilder stop x2 and 5R target, 48h expiry. Spread observed; other costs sensitivities.",
        model_sha256={p:checksum(HERE/p) for p in ("yen-band.mjs","yen_alternate.py","histdata_audit.py","paper.py")},
        controls=controls,histdata_outcomes={k:stats(v) for k,v in results.items()},actual_exness_repaired_hours=0))
    print([(s,r["eligible"],r["warm"],len(r["events"])) for s,r in controls.items()],stats(results["5"]))


if __name__=="__main__":
    main()

