"""Bounded forced-order source triage and delayed top-of-book subscriber replay."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import gzip
import hashlib
from pathlib import Path
from time import sleep
from urllib.error import HTTPError
from urllib.request import urlopen

import numpy as np
import pandas as pd

from acquire import HERE, checksum, claim_usage, read_json
from panel import FIVE, HOUR, DAY, load_panel, stamp
from profit_first import book, realized_risk
from quote_audit import quotes, score, valid_quotes
from run import write_gz
from subscriber import result_stats


CAP=256*1024
PILOT="2025-07-01"


def restore(store, quote, pin):
    day,symbol=quote["date"],quote["symbol"]
    url=f"https://datasets.tardis.dev/v1/binance-futures/liquidations/{day.replace('-','/')}/{symbol}.csv.gz"
    if pin and pin["url"]!=url:
        raise ValueError("Changed liquidation file identity")
    if pin and pin["status"]!="verified":
        return {k:v for k,v in pin.items() if k!="counts"}
    folder=store/"forced-orders"
    folder.mkdir(exist_ok=True)
    path=folder/f"{day}-{symbol}.csv.gz"
    if not path.exists():
        for attempt in range(3):
            try:
                with urlopen(url,timeout=15) as response:
                    if response.status!=200:
                        raise ValueError("Incomplete liquidation file")
                    payload=response.read(CAP+1)
                if len(payload)>CAP:
                    return dict(date=day,symbol=symbol,url=url,status="over_small_file_budget")
                gzip.decompress(payload)
                if pin and hashlib.sha256(payload).hexdigest()!=pin["sha256"]:
                    raise ValueError("Liquidation source changed")
                temp=path.with_suffix(".part")
                temp.write_bytes(payload)
                temp.replace(path)
                break
            except HTTPError as exc:
                if exc.code in (401,403,404) and not pin:
                    return dict(date=day,symbol=symbol,url=url,status=f"HTTP {exc.code}")
                if attempt==2:
                    raise
                sleep(1+attempt)
    digest=checksum(path)
    if pin and digest!=pin["sha256"]:
        raise ValueError("Changed cached liquidation reports")
    return dict(date=day,symbol=symbol,url=url,status="verified",sha256=digest,bytes=path.stat().st_size)


def candidates(store, r, tape):
    day,symbol=r["date"],r["symbol"]
    start=stamp(day)
    path=store/"forced-orders"/f"{day}-{symbol}.csv.gz"
    df=pd.read_csv(path)
    if not (df.exchange.eq("binance-futures").all() and df.symbol.eq(symbol).all() and
            df.side.isin(["buy","sell"]).all() and df.local_timestamp.is_monotonic_increasing and
            np.isfinite(df[["price","amount","local_timestamp","timestamp"]]).all().all() and
            (df[["price","amount"]]>0).all().all()):
        raise ValueError("Invalid forced-order source")
    bounded=df.local_timestamp.between(start*1000,(start+DAY)*1000-1)&((df.local_timestamp-df.timestamp).abs()<=2_000_000)
    recent=df[bounded].drop_duplicates(subset=["timestamp","side","price","amount"]).copy()
    recent["notional"]=recent.price*recent.amount
    obs=Counter(source_reports=len(df),clock_valid_distinct_reports=len(recent))
    signals=[]
    for bucket,block in recent.groupby((recent.local_timestamp//(FIVE*1000))*FIVE):
        boundary=int(bucket//HOUR*HOUR)
        at=int(bucket+2*FIVE)
        if at+4*HOUR>start+DAY or boundary not in tape.observed.index or not tape.observed.at[boundary,symbol]:
            continue
        prior=tape.hours["quote_volume"].at[boundary,symbol]/12
        if not np.isfinite(prior) or prior<=0:
            continue
        gross=block.notional.sum()
        buy=block.loc[block.side=="buy","notional"].sum()
        if (block.local_timestamp//1_000_000).nunique()<3 or gross<max(100_000,.02*prior) or max(buy,gross-buy)<.8*gross:
            continue
        obs["material_buckets"]+=1
        side=1 if buy>=.8*gross else -1
        i=(int(bucket)-tape.start)//FIVE
        bars=tape.native[symbol][i-12:i+2]
        if bars.shape!=(14,4) or not np.isfinite(bars).all():
            continue
        opened,first,price=bars[-2,0],bars[-2,3],bars[-1,3]
        move=side*(first-opened)
        if move<=0 or side*(price-opened)<.5*move:
            continue
        risk=max(.008*price,2*np.median(bars[:12,1]-bars[:12,2]))
        obs["confirmed"]+=1
        signals.append(dict(signal_id=f"forced/{symbol}/{at}",symbol=symbol,side=side,confirmed_at=at,watch_at=int(bucket+FIVE),
                 price=float(price),stop=float(price-side*risk),target=float(price+side*2*risk),entry_min=float(price-.35*risk),
                 entry_max=float(price+.35*risk),reported_dollars=float(gross),rank=float(tape.turnover_rank.at[boundary,symbol]),
                 deadline=at+4*HOUR,arrivals={str(lag):{} for lag in (0,5,15)}))
    return dict(obs),signals


def run(store,stage):
    if stage=="later" and not book("forced-pilot.json.gz")["advance"]:
        raise ValueError("Liquidation screen did not earn more source files")
    sources=[r for r in read_json(HERE/"quote-inputs.json") if (r["date"]==PILOT)==(stage=="pilot")]
    dates=sorted({r["date"] for r in sources})
    for d in dates:
        end=(pd.Timestamp(d)+timedelta(days=1)).date().isoformat()
        claim_usage(store,"crypto",d+"T00:00:00Z",end+"T00:00:00Z","development","mission-B-forced-flow-feasibility")
    name=f"forced-{stage}.json.gz"
    pins={(r["date"],r["symbol"]):r for r in book(name)["inputs"]} if (HERE/name).exists() else {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        records=list(pool.map(lambda r:restore(store,r,pins.get((r["date"],r["symbol"]))),sources))
    feed_manifest=read_json(HERE/"spot-flow-inputs.json")["later"] if stage=="later" else None
    first=load_panel(store,"2025-08-01" if stage=="pilot" else "2025-12-01")
    later=load_panel(store,"2026-03-01",{**feed_manifest,"archives":[r for r in feed_manifest["archives"] if r["kind"]!="spot"]}) if feed_manifest else None
    all_signals=[]
    for row in records:
        if row["status"]=="verified":
            tape=first if row["date"]<"2025-12-01" else later
            row["counts"],signals=candidates(store,row,tape)
            all_signals.extend((row["date"],event) for event in signals)
    quote_pins={(r["date"],r["symbol"]):r["sha256"] for r in sources if r["status"]=="verified"}
    # Read a matched quote file once, only for a contract with a confirmed candidate.
    groups={}
    for d,e in all_signals:
        groups.setdefault((d,e["symbol"]),[]).append(e)
    for (d,symbol),entries in groups.items():
        path=store/"quote-audit"/f"{d}-{symbol}.csv.gz"
        if checksum(path)!=quote_pins[d,symbol]:
            raise ValueError("Matched quote changed")
        q=quotes(path,symbol,d)
        valid=valid_quotes(q)
        tape=first if d<"2025-12-01" else later
        for e in entries:
            e["arrivals"]={str(k):score(q,e,d,k,tape.funding[symbol],tape.start,horizon_hours=4,valid=valid) for k in (0,5,15)}
    accepted,until,batch=[],{},{}
    rejected=Counter()
    for _,e in sorted(all_signals,key=lambda z:(z[1]["confirmed_at"],z[1]["rank"],z[1]["symbol"])):
        at,symbol,side=e["confirmed_at"],e["symbol"],e["side"]
        if until.get(symbol,0)>at:
            rejected["active_symbol"]+=1
            continue
        if batch.get(side)==at//HOUR:
            rejected["same_direction_in_hour"]+=1
            continue
        batch[side]=at//HOUR
        accepted.append(e)
        primary=e["arrivals"]["0"]
        until[symbol]=(primary["closed_local_us"]+999)//1000 if "closed_local_us" in primary else e["deadline"]
    arms={}
    for lag in (0,5,15):
        fills=[e["arrivals"][str(lag)] for e in accepted]
        closed=sorted((r for r in fills if "net_r" in r),key=lambda r:r["closed_local_us"])
        durations=[(r["closed_local_us"]-r["arrival_local_us"])/3_600_000_000 for r in closed]
        for fee in (5,15):
            values=[r["net_r"][str(fee)] for r in closed]
            arms[f"{lag}m/{fee}bps"]=dict(**result_stats(values),**realized_risk(values),statuses=dict(Counter(r["status"] for r in fills)),
                 median_hours=float(np.median(durations)) if durations else None)
    s=arms["15m/15bps"]
    advance=all(r["status"]=="verified" for r in records) and s["completed"]>=4 and (s["profit_factor"] or 0)>=1.5 and s["expectancy_r"]>0
    proof={f:checksum(HERE/f) for f in ("quote-inputs.json","inputs.json","FORCED-FLOW.md")}
    if feed_manifest:
        proof["spot-flow-inputs.json"]=checksum(HERE/"spot-flow-inputs.json")
    proof["forced_flow.py"]=checksum(Path(__file__))
    write_gz(HERE/name,dict(sources=proof,inputs=records,events=[e for _,e in all_signals],accepted=[e["signal_id"] for e in accepted],
             rejections=dict(rejected),arms=arms,advance=advance,calendar_frequency=None,provider_delivered=None))
    print(stage,Counter(r["status"] for r in records),"source bytes",sum(r.get("bytes",0) for r in records),
          "confirmed",len(all_signals),"accepted",len(accepted),s,flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage",choices=("pilot","later"))
    p.add_argument("--store",type=Path,required=True)
    a=p.parse_args()
    run(a.store.resolve(),a.stage)
