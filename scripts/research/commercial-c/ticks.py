"""Check every frozen October proposal against the original ordered Exness tick sequence."""
import gzip
import argparse
import json
import zipfile
import numpy as np
import pandas as pd

from market import Panel
from paper import Replay, stats
from quotes import CACHE, OUT, checksum, month_bounds
from study import compressed, fingerprint


def merge_ranges(events, configs):
    ranges = sorted((e["at"]*60000, (e["at"]+configs[e["key"]]["hold"]+1)*60000) for e in events)
    merged = []
    for a,b in ranges:
        if merged and a <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a,b])
    return np.array(merged).ravel()


def read_ticks(symbol, ranges, record):
    archive = CACHE / "quotes" / record["url"].rsplit("/",1)[1]
    if checksum(archive) != record["archive_sha256"]:
        raise ValueError("Tick archive revision")
    parts = []
    with zipfile.ZipFile(archive) as z, z.open(next(n for n in z.namelist() if n.endswith(".csv"))) as data:
        for chunk in pd.read_csv(data, usecols=["Timestamp","Symbol","Bid","Ask"],chunksize=200000):
            if not chunk.Symbol.eq(symbol+"_Raw_Spread").all():
                raise ValueError("Tick symbol mismatch")
            t = pd.to_datetime(chunk.Timestamp,utc=True,format="mixed").to_numpy(dtype="datetime64[ms]").astype("int64")
            keep = np.searchsorted(ranges, t, side="right") % 2 == 1
            if keep.any():
                parts.append(np.column_stack((t[keep],chunk.Bid[keep],chunk.Ask[keep])))
    ticks = np.concatenate(parts) if parts else np.empty((0, 3))
    if record["unique_utc_days_reordered"]:
        ticks = ticks[np.argsort(ticks[:,0]//86400000,kind="stable")]
    if np.any(np.diff(ticks[:,0])<0):
        raise ValueError("Unordered ticks")
    return ticks


def waiting_entry(replay, e, cfg, delay, stress, improvement):
    symbol, side, at, ref, risk = (e[k] for k in ("symbol","side","at","entry","risk"))
    t, q = replay.times[symbol], replay.values[symbol]
    start,end = t.searchsorted([at+delay,at+30])
    if start>=len(t) or t[start]!=at+delay or not len(t) or t[0]!=at:
        return {"state":"missing_arrival"}
    entry_side=q[:,4 if side==1 else 0]
    exit_side=q[:,0 if side==1 else 4]
    slip=(.05 if stress else .02) if symbol=="XAUUSD" else entry_side*(1.5 if stress else .5)/10000
    deviation=(side*(entry_side-ref)+slip)/risk
    meets=np.flatnonzero((deviation[start:end]>=-.35)&(deviation[start:end]<=-improvement))
    fill=start+int(meets[0]) if len(meets) else end
    checks=q[:min(fill+1,end)]
    if len(checks) and np.any(np.diff(checks[:,9])>300000):
        return {"state":"missing_prearrival"}
    mark=side*(exit_side[:min(fill+1,end)]-ref)/risk
    if np.any(mark<=-1) or np.any(mark>=cfg["target"]):
        return {"state":"invalid_before_arrival"}
    if fill>=end:
        return {"state":"expired_limit"}
    fill_minute=int(t[fill])
    replay.times[symbol],replay.values[symbol]=t[fill:],q[fill:]
    try:
        result=replay.trade(dict(e,at=fill_minute),dict(cfg,hold=cfg["hold"]-(fill_minute-at)),0,stress,True)
        return dict(result,confirmation_to_entry_ms=int(q[fill,9]-at*60000))
    finally:
        replay.times[symbol],replay.values[symbol]=t,q


def main(period, manifest=None):
    config = {fingerprint(c)[:12]:c for c in json.loads((OUT/"frozen.json").read_text())}
    ledger = json.load(gzip.open(OUT/f"events-{period}.json.gz"))
    panel = Panel(period)
    replay = Replay(panel)
    if manifest is None:
        manifest = json.loads((OUT/"data-manifest.json").read_text())["inputs"]
    outputs = {}
    for s in sorted({e["symbol"] for e in ledger["events"]}):
        events = [e for e in ledger["events"] if e["symbol"]==s]
        ranges=merge_ranges(events,config)
        parts=[]
        for r in manifest:
            if r["symbol"]!=s or r["month"] not in panel.months:
                continue
            a,b=[pd.Timestamp(d).value//1_000_000 for d in month_bounds(r["month"])]
            if np.any((ranges[::2]<b)&(ranges[1::2]>a)):
                parts.append(read_ticks(s,ranges,r))
        ticks=np.concatenate(parts)
        for e in events:
            c = config[e["key"]]
            begin,end = ticks[:,0].searchsorted([e["at"]*60000,(e["at"]+c["hold"]+1)*60000])
            ts,bid,ask = ticks[begin:end].T
            replay.times[s] = (ts//60000).astype("int64")
            replay.values[s] = np.column_stack((bid,bid,bid,bid,ask,ask,ask,ask,np.ones(len(ts)),ts,ts))
            outcomes = {}
            for d, stress in ((0,False),(5,False),(15,False),(5,True),(15,True)):
                outcomes[str(d)+("_stress" if stress else "")] = replay.trade(e,c,d,stress,True)
                if period=="transfer":
                    for improvement in (0,.15):
                        outcomes[f"wait{improvement}_{d}"+("_stress" if stress else "")]=waiting_entry(replay,e,c,d,stress,improvement)
            outputs[e["identity"]] = outcomes
    selected = ledger["selected"]
    indices = {e["identity"]:e for e in ledger["events"]}
    summary = {k:stats([outputs[i][k] for i in selected]) for k in next(iter(outputs.values()))}
    changes = {k:sum(outputs[i][k]["state"]!=indices[i]["outcomes"][k]["state"] for i in selected)
               for k in ("0","5","15","5_stress","15_stress")}
    compressed(OUT/f"ticks-{period}.json.gz",dict(outcomes=outputs, selected=summary,
        minute_to_tick_state_changes=changes, raw_sources={r["symbol"]+"-"+r["month"]:r["archive_sha256"]
        for r in manifest if r["month"] in panel.months and any(e["day"][:7]==r["month"] and e["symbol"]==r["symbol"] for e in ledger["events"])}))
    print(period,"ordered reference",len(outputs),"proposals",len(selected),"selected",summary["5"])


if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("period",choices=["review","transfer"],default="review",nargs="?")
    main(p.parse_args().period)
