"""Upper bound on the signal supply of a causal 24-hour, funding-only carry rule."""
import argparse
from bisect import bisect_right
from collections import Counter
from pathlib import Path

from acquire import HERE, checksum, read_json
from panel import DAY, HOUR, read_archive, stamp
from spot_flow import spot_fields
from panel import load_panel
from subscriber import day_grid, local_day
from qualify import lock


def funding_window(rows, times, at):
    i=bisect_right(times,at)
    start=bisect_right(times,at-DAY)
    if start==i or start==0 or i==0:
        return None
    history=rows[start-1:i]
    # Use actual times to discover last-known cadence; tolerate the recorded millisecond settlement jitter.
    for (prior,interval,_),(nxt,_,_) in zip(history,history[1:]):
        if abs(nxt-prior-interval*HOUR)>1000:
            return None
    prior=history[0]
    last=history[-1]
    if at>=last[0]+last[1]*HOUR+1000 or prior[0]+prior[1]*HOUR<at-DAY-1000:
        return None
    return sum(rate for _,_,rate in history[1:])


def analyze(store):
    previous=read_json(HERE/"spot-flow-inputs.json")
    future=read_json(HERE/"adaptive-inputs.json")
    scopes=[("first",previous["first"],"2025-06-01","2025-09-01"),
            ("later",previous["later"],"2025-12-01","2026-03-01"),
            ("forward",future,"2026-03-01","2026-09-01")]
    book={}
    for key,manifest,begin,end in scopes:
        first,last=stamp(begin),stamp(end)
        dates=day_grid(first,last)
        tape=load_panel(store,end,{**manifest,"archives":[r for r in manifest["archives"] if r["kind"]!="spot"]})
        spot=spot_fields(store,tape,manifest["archives"])["quote"]
        liquid=spot.rolling(24).count().eq(24)&spot.rolling(24).min().gt(0)&tape.observed
        streams={s:[] for s in tape.symbols}
        for r in manifest["archives"]:
            if r["kind"]=="fundingRate" and r["status"]=="verified":
                f=read_archive(store,r)
                streams[r["symbol"]].extend((int(t),int(h),float(rate)) for t,h,rate in
                                           zip(f.calc_time,f.funding_interval_hours,f.last_funding_rate))
        known=Counter()
        raw={8:0,15:0}
        held={8:{},15:{}}
        ledger={8:[],15:[]}
        for symbol,rows in sorted(streams.items()):
            rows.sort()
            t=[row[0] for row in rows]
            for at in range(first+DAY,last-DAY,HOUR):
                if not liquid.at[at,symbol]:
                    continue
                trailing=funding_window(rows,t,at)
                if trailing is None:
                    continue
                known[symbol]+=1
                for bps in (8,15):
                    threshold=4*bps/10000
                    if trailing<threshold:
                        continue
                    raw[bps]+=1
                    if held[bps].get(symbol,0)>at:
                        continue
                    held[bps][symbol]=at+DAY
                    realized=funding_window(rows,t,at+DAY)
                    ledger[bps].append(dict(symbol=symbol,at=at,prior_24h=trailing,future_24h=realized))
        stats={}
        for bps in (8,15):
            daily=dict.fromkeys(dates,0)
            for e in ledger[bps]: daily[local_day(e["at"])]+=1
            stats[bps]=dict(raw_hourly_observations=raw[bps],admissions=len(ledger[bps]),daily=daily,
                            capacity_per_nairobi_day=len(ledger[bps])/len(daily),ledger=ledger[bps])
            print(key,bps,len(ledger[bps]),stats[bps]["capacity_per_nairobi_day"],flush=True)
        book[key]=dict(eligible_observation_hours=dict(known),arms=stats)
    lock(HERE/"carry-capacity.json",dict(source_sha256={n:checksum(HERE/n) for n in ("spot-flow-inputs.json","adaptive-inputs.json")},folds=book))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--store",required=True,type=Path)
    analyze(p.parse_args().store)
