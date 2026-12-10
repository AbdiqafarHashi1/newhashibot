"""Two frozen forward research blocks for the leveraged Gold position-building hypothesis."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import argparse
import json
from pathlib import Path
import re
from urllib.error import HTTPError
from urllib.request import urlopen
import zipfile

import numpy as np
import pandas as pd

from flow_transfer_ticks import price_ordered
from market import Panel, PERIODS
from paper import Replay, stats
from portfolio import select_events
from premium_study import inputs as premium_inputs, events_for
from quotes import CACHE, HERE, atomic_json, checksum, claim_usage, month_bounds, prepare, records
from session_study import REPORT, SCENARIOS, summarize
from study import compressed

BLOCKS = {"june":("2026-06","2026-06-08","2026-07-01"), "august":("2026-08","2026-08-10","2026-09-01")}
ARMS = ("rising", "flat_or_falling", "all_opposite", "convergence")


def get(url):
    with urlopen(url,timeout=30) as r:
        return r.read()


def acquire(period):
    month, start, end = BLOCKS[period]
    PERIODS[period] = ([month],start,end)
    for market in ("gold","crypto"):
        claim_usage(CACHE,market,*month_bounds(month),"development","Mission-C")
    premium = premium_inputs(period)
    report = REPORT / f"position-{period}-inputs.json"
    old = json.loads(report.read_text()) if report.exists() else {}
    prior = {("XAUUSD",month):old["dealer"]} if old else {}
    pins = {u:r["sha256"] for r in records() if r["venue"]=="Exness Raw Spread" and r["hash_unit"]=="archive" for u in r["urls"]}
    dealer = prepare(("XAUUSD",month),pins,prior)
    root = CACHE/"open-interest"
    root.mkdir(parents=True,exist_ok=True)
    def fetch(day):
        name=f"XAUUSDT-metrics-{day}.zip"
        url="https://data.binance.vision/data/futures/um/daily/metrics/XAUUSDT/"+name
        file=root/name
        earlier=old.get("metrics",{}).get(day,{})
        try:
            if "sha256" in earlier:
                digest=earlier["sha256"]
            else:
                digest, filename=get(url+".CHECKSUM").decode().split()
                if filename!=name or not re.fullmatch("[0-9a-fA-F]{64}",digest):
                    raise ValueError("Metrics checksum format")
            if not file.exists():
                file.write_bytes(get(url))
        except HTTPError as exc:
            if exc.code!=404 or "sha256" in earlier:
                raise
            return day,dict(url=url,status="source_http_404")
        if checksum(file)!=digest:
            raise ValueError(f"Metrics archive changed for {day}")
        return day,dict(url=url,sha256=digest)
    dates=pd.date_range(month+"-01",end,inclusive="left",freq="D").strftime("%Y-%m-%d")
    with ThreadPoolExecutor(max_workers=4) as pool:
        metrics=dict(pool.map(fetch,dates))
    result=dict(dealer=dealer,premium=premium,metrics=metrics)
    if old and old!=result:
        raise ValueError("Input manifest changed")
    atomic_json(report,result)
    return result


def contracts(manifest):
    frames=[]
    for day,row in manifest.items():
        if "sha256" not in row:
            continue
        path=CACHE/"open-interest"/row["url"].split("/")[-1]
        if checksum(path)!=row["sha256"]:
            raise ValueError("Metrics SHA256 differs")
        with zipfile.ZipFile(path) as z:
            if z.namelist()!=[path.stem+".csv"]:
                raise ValueError("Metrics archive member")
            with z.open(z.namelist()[0]) as f:
                table=pd.read_csv(f,usecols=["create_time","symbol","sum_open_interest"])
        utc=pd.to_datetime(table.create_time,utc=True)
        if not table.symbol.eq("XAUUSDT").all() or not utc.dt.strftime("%Y-%m-%d").eq(day).all():
            raise ValueError(f"Wrong symbol or clock in {path.name}")
        times=utc.astype("int64")//60_000_000_000
        valid=(utc.dt.second==0)&(times%5==0)&(table.sum_open_interest>0)&np.isfinite(table.sum_open_interest)
        frames.append(pd.Series(table.sum_open_interest[valid].to_numpy(),index=times[valid]))
    if not frames:
        return pd.Series(dtype=float)
    combined=pd.concat(frames)
    # A duplicate snapshot cannot tell the observer which contract count was current.
    return combined[~combined.index.duplicated(keep=False)].sort_index()


def classify(interest,watch):
    window=interest.reindex(range(watch-40,watch-9,5))
    if window.isna().any():
        return "missing"
    return "rising" if window.iloc[-1]>window.iloc[0] else "flat_or_falling"


def run(period):
    manifest=acquire(period)
    interest=contracts(manifest["metrics"])
    panel=Panel(period,symbols=["XAUUSD"])
    opposite,funnel=events_for(panel,"opposite")
    convergence,_=events_for(panel,"convergence")
    records_out={}
    counts=Counter()
    for e in opposite:
        bucket=classify(interest,e["watch"])
        e["interest_class"]=bucket
        if bucket!="missing":
            e["oi_before"]=float(interest.loc[e["watch"]-40])
            e["oi_after"]=float(interest.loc[e["watch"]-10])
        counts[bucket]+=1
    replay=Replay(panel)
    cfg=dict(hold=120,target=1.)
    for e in opposite+convergence:
        e["outcomes"]={k:replay.trade(e,cfg,d,s,True) for k,d,s in SCENARIOS}
    changes=price_ordered(replay,opposite+convergence,[manifest["dealer"]])
    arms=dict(rising=[e for e in opposite if e["interest_class"]=="rising"],
              flat_or_falling=[e for e in opposite if e["interest_class"]=="flat_or_falling"],
              all_opposite=opposite,convergence=convergence)
    for name,rows in arms.items():
        kept,rejected=select_events(rows)
        records_out[name]=summarize(rows,kept,rejected,dict(premium=funnel,open_interest=dict(counts)),panel.daily)
    tape=REPORT/f"position-{period}-ordered.json.gz"
    compressed(tape,records_out)
    code={s:checksum(HERE/s) for s in ("position_build.py","premium_study.py","flow_transfer_ticks.py","ticks.py",
         "market.py","paper.py","session_value.py","session_study.py","score.py","study.py","quotes.py","portfolio.py")}
    summary={n:{k:v for k,v in r.items() if k not in ("events","rejected","selected_ids")} for n,r in records_out.items()}
    result=dict(scoring=PERIODS[period][1:],inputs=checksum(REPORT/f"position-{period}-inputs.json"),code=code,
        receipt_sha256=checksum(tape),protocol=checksum(REPORT/"OPEN-INTEREST-PROTOCOL.md"),minute_to_tick_state_changes=changes,
        usable_interest_snapshots=len(interest),arms=summary)
    atomic_json(REPORT/f"position-{period}-ordered-summary.json",result)
    for name,s in summary.items():
        print(period,name,s["wins"],s["completed"],s["profit_factor"],s["net_r"],s["scenarios"]["15_stress"]["net_r"],flush=True)


def decision():
    from session_study import read_gz
    res=[read_gz(REPORT/f"position-{p}-ordered.json.gz") for p in BLOCKS]
    values=[e["outcomes"]["5"] for block in res for e in block["rising"]["events"] if e["identity"] in set(block["rising"]["selected_ids"])]
    pooled=stats(values)
    approved=(pooled["completed"]>=30 and (pooled["profit_factor"] or 0)>=1.5 and (pooled["win_rate"] or 0)>=.65 and
        all(b["rising"]["completed"]>=10 and b["flat_or_falling"]["completed"]>0 and
            b["rising"]["expectancy_r"]>b["flat_or_falling"]["expectancy_r"] and
            all(b["rising"]["scenarios"][k]["net_r"]>0 for k in ("5_stress","15_stress")) for b in res))
    print("Rising pooled",pooled,"advanced",approved)
    atomic_json(REPORT/"position-decision.json",dict(pooled=pooled,passed=approved))


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("phase",choices=(*BLOCKS,"decision"))
    p=parser.parse_args().phase
    if p=="decision":
        decision()
    else:
        run(p)
