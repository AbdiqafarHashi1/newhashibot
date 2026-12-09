"""Validate the second publisher's clocks and audit USDJPY hours without importing an Exness calendar."""
import json
import zipfile
import numpy as np
import pandas as pd

from quotes import CACHE, OUT, atomic_json, checksum


def tick_chunks(record):
    path=CACHE/f"histdata-{record['requested_market']}-{record['month']}.zip"
    if checksum(path)!=record["archive_sha256"]:
        raise ValueError("Changed HistData ZIP")
    expected=record["month"].replace("-","")
    watermark=-1
    with zipfile.ZipFile(path) as archive, archive.open(record["member"]) as stream:
        for frame in pd.read_csv(stream,header=None,names=["local","bid","ask","vol"],chunksize=350000):
            if not frame.local.str.startswith(expected).all():
                raise ValueError("Tick outside registered local month")
            # The publisher uses fixed EST even over the Sunday US daylight-saving transition.
            t=pd.to_datetime(frame.local,format="%Y%m%d %H%M%S%f",utc=True).to_numpy(dtype="datetime64[ms]").astype("int64")+5*3600000
            bid,ask=frame.bid.to_numpy(),frame.ask.to_numpy()
            # Keep every row for coverage. A delayed stamp cannot be inserted retroactively
            # into decisions already evaluated on the publisher's previous record clock.
            latest=np.maximum.accumulate(np.maximum(t,watermark))
            on_time=t==latest
            watermark=int(latest[-1])
            ok=np.isfinite(bid)&np.isfinite(ask)&(bid>0)&(ask>=bid)
            yield t,bid,ask,ok,on_time


def milliseconds(s):
    return pd.Timestamp(s).value//1_000_000


def audit():
    hours=json.loads(open("docs/research/mission1-forex-20261203/rollover-diagnostic.json").read())["evidence"][1]["losses"]
    yen=json.loads((OUT/"histdata-yen-rollovers.json").read_text())["results"]
    gold=json.loads((OUT/"histdata-input.json").read_text())["results"]
    records=[]
    for r in yen+gold:
        symbol=r["requested_market"]
        dates=[x["open"] for x in hours if x["open"][:7]==r["month"]] if symbol=="USDJPY" else [
            r["month"]+("-08" if r["month"].endswith("04") else "-02")+f"T{h:02}:00:00Z" for h in (8,14)]
        starts=[milliseconds(d) for d in dates]
        samples={d:[] for d in dates}
        total=bad=late=0
        first=last=None
        for ts,b,a,ok,on_time in tick_chunks(r):
            total+=len(ts)
            bad+=int((~ok).sum())
            late+=int((~on_time).sum())
            first=int(ts.min()) if first is None else min(first,int(ts.min()))
            last=int(ts.max()) if last is None else max(last,int(ts.max()))
            for d,start in zip(dates,starts):
                valid=ok&(ts>=start)&(ts<start+3600000)
                if valid.any():
                    samples[d].append(np.column_stack((ts[valid],b[valid],a[valid])))
        windows=[]
        for d,start in zip(dates,starts):
            rows=np.concatenate(samples[d]) if samples[d] else np.empty((0,3))
            t=(rows[:,0]-start).astype("int64")
            observed=np.unique(t//300000)
            windows.append(dict(utc=d,paired_ticks=len(t),observed_minutes=len(np.unique(t//60000)),
                m5_slots=observed.tolist(),median_spread=float(np.median(rows[:,2]-rows[:,1])) if len(t) else None,
                first_bid=float(rows[0,1]) if len(t) else None,first_ask=float(rows[0,2]) if len(t) else None))
        records.append(dict(symbol=symbol,month=r["month"],archive=r["archive_sha256"],ticks=total,invalid_sides=bad,
            earlier_than_prior_timestamp=late,first_utc_ms=first,last_utc_ms=last,windows=windows))
    target=[w for r in records if r["symbol"]=="USDJPY" for w in r["windows"]]
    report=dict(publisher="HistData Generic ASCII T",underlying_liquidity_provider=None,
        timezone="Fixed EST, UTC-05:00 throughout",quote_volume="unavailable, publisher supplies zero volume",
        source_spec="https://www.histdata.com/f-a-q/data-files-detailed-specification/",scope="alternate venue coverage only, no substitution",
        records=records,yen_disputed_hours=len(target),yen_complete_twelve_slots=sum(len(w["m5_slots"])==12 for w in target),
        yen_with_paired_quotes=sum(w["paired_ticks"]>0 for w in target),actual_exness_repaired_hours=0)
    atomic_json(OUT/"alternate-coverage.json",report)
    print(report["yen_disputed_hours"],report["yen_complete_twelve_slots"],report["yen_with_paired_quotes"],[(r["month"],r["symbol"],r["ticks"],r["invalid_sides"]) for r in records])


if __name__=="__main__":
    audit()

