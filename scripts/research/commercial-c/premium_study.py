"""Predeclared XAUUSDT perpetual premium convergence on dealer XAUUSD, including two controls."""
import argparse
from collections import Counter
from functools import lru_cache
import json
from pathlib import Path
import platform
import re
import sys
from urllib.request import urlopen
import zipfile

import numpy as np
import pandas as pd

from flow_transfer_ticks import price_ordered
from market import Panel, PERIODS
from paper import Replay
from portfolio import select_events
from quotes import CACHE, HERE, OUT, atomic_json, checksum, claim_usage, month_bounds
from session_study import REPORT, SCENARIOS, read_gz, summarize
from session_value import session_names
from study import code_pins, compressed, screen_prepared

ARMS = ("convergence", "opposite", "lagged", "three_gold", "premium_gate")


def inputs(period):
    months = PERIODS[period][0]
    root = CACHE / "premium"
    root.mkdir(parents=True, exist_ok=True)
    path = REPORT / f"premium-{period}-inputs.json"
    saved = json.loads(path.read_text()) if path.exists() else {}
    pins = {}
    for month in months:
        for market in ("gold", "crypto"):
            claim_usage(CACHE, market, *month_bounds(month), "development", "Mission-C")
        name = f"XAUUSDT-5m-{month}.zip"
        url = "https://data.binance.vision/data/futures/um/monthly/premiumIndexKlines/XAUUSDT/5m/" + name
        file = root / name
        if month in saved:
            digest = saved[month]["sha256"]
        else:
            with urlopen(url + ".CHECKSUM", timeout=25) as resp:
                digest, vendor_name = resp.read().decode().split()
            if vendor_name != name or not re.fullmatch("[a-fA-F0-9]{64}", digest):
                raise ValueError("Unexpected premium checksum")
        if not file.exists():
            with urlopen(url, timeout=45) as resp:
                file.write_bytes(resp.read())
        if checksum(file) != digest:
            raise ValueError("Premium archive SHA256 mismatch")
        pins[month] = dict(symbol="XAUUSDT", month=month, url=url, sha256=digest)
    if saved and saved != pins:
        raise ValueError("Changed premium source manifest")
    atomic_json(path, pins)
    return pins


@lru_cache(maxsize=None)
def premiums(period):
    frames = []
    for month, r in json.loads((REPORT / f"premium-{period}-inputs.json").read_text()).items():
        name = r["url"].split("/")[-1]
        file = CACHE / "premium" / name
        if checksum(file) != r["sha256"]:
            raise ValueError("Changed premium input")
        with zipfile.ZipFile(file) as z:
            if z.namelist() != [file.stem + ".csv"]:
                raise ValueError("Unexpected premium archive member")
            with z.open(z.namelist()[0]) as csv:
                a = pd.read_csv(csv, usecols=["open_time","open","high","low","close","close_time"])
        start, end = [pd.Timestamp(x).value // 1000000 for x in month_bounds(month)]
        if (a.empty or a.open_time.min() < start or a.open_time.max() >= end or a.open_time.duplicated().any()
                or not a.open_time.is_monotonic_increasing or (a.open_time % 300000 != 0).any()
                or (a.close_time != a.open_time + 299999).any() or not np.isfinite(a.to_numpy()).all()
                or (a.low > a[["close","open"]].min(axis=1)).any() or (a.high < a[["close","open"]].max(axis=1)).any()):
            raise ValueError("Invalid premium bucket")
        frames.append(pd.Series(a.close.to_numpy(), index=a.open_time.to_numpy()//60000 + 5))
    bars = pd.concat(frames)
    return bars.reindex(range(bars.index[0],bars.index[-1]+1,5))


def premium_levels(series):
    prior = series.shift().rolling(288)
    return pd.DataFrame(dict(close=series, lower=prior.quantile(.1), center=prior.median(), upper=prior.quantile(.9)))


def events_for(panel, arm):
    levels = premium_levels(premiums(panel.period))
    counts = Counter()
    if arm in ("three_gold", "premium_gate"):
        original = read_gz(OUT / f"events-{panel.period}.json.gz")["events"]
        ticks = read_gz(OUT / "ticks-transfer.json.gz")["outcomes"] if panel.period == "transfer" else None
        events = []
        for e in original:
            if e["symbol"] != "XAUUSD":
                continue
            counts["source_confirmed"] += 1
            if arm == "premium_gate" and e["rule"] != "pullback":
                if e["at"] not in levels.index or not np.isfinite(levels.at[e["at"],"center"] + levels.at[e["at"],"close"]):
                    counts["missing_premium"] += 1
                    continue
                if e["side"] * (levels.at[e["at"],"close"] - levels.at[e["at"],"center"]) >= 0:
                    counts["wrong_premium_side"] += 1
                    continue
            if ticks is not None:
                e["outcomes"] = {k:ticks[e["identity"]][k] for k,_,_ in SCENARIOS}
            events.append(e)
        return events, dict(counts)
    dealer = panel.features("XAUUSD",5)
    source = (levels.shift(36) if arm == "lagged" else levels).reindex(dealer.index)
    names = session_names(dealer.index)
    warm = dealer.close.rolling(13).count().eq(13)
    mid = (dealer.close + dealer.ask_close) / 2
    observed = source.center.notna() & source.close.notna()
    good = (dealer.index >= panel.start) & (dealer.index < panel.end-5) & dealer.day.isin(panel.daily) & (names != "")
    events = []
    for d in (1,-1):
        extreme = ((source.close < source.lower) & (source.close < 0) if d == 1 else
                   (source.close > source.upper) & (source.close > 0))
        watches = good & extreme & ~extreme.shift(fill_value=False) & observed.shift(fill_value=False)
        for i in np.flatnonzero(watches):
            counts["watch"] += 1
            if names[i+1] != names[i] or dealer.day.iat[i] != dealer.day.iat[i+1]:
                counts["session_expiry"] += 1
                continue
            if not warm.iat[i] or not np.isfinite(source.close.iat[i+1] + mid.iat[i+1]) or not dealer.atr.iat[i] > 0:
                counts["missing_input"] += 1
                continue
            watch, nxt = dealer.iloc[i], dealer.iloc[i+1]
            adverse = (watch.low - nxt.low) if d == 1 else (nxt.ask_high - watch.ask_high)
            if adverse >= watch.atr:
                counts["invalidated"] += 1
                continue
            distance = source.center.iat[i] - source.close.iat[i]
            if d * (source.close.iat[i+1] - source.close.iat[i] - .5*distance) < 0 or d*(mid.iat[i+1]-mid.iat[i]) <= 0:
                counts["expired_confirmation"] += 1
                continue
            side = -d if arm == "opposite" else d
            at = int(dealer.index[i+1])
            span = source.upper.iat[i] - source.lower.iat[i]
            events.append(dict(identity=f"xau-perp:{arm}:{side}:{at}",symbol="XAUUSD",side=side,day=nxt.day,session=names[i],
                watch=at-5,at=at,entry=nxt.ask_close if side==1 else nxt.close,risk=2*watch.atr,
                score=abs(distance)/span if span > 0 else 0.,premium=source.close.iat[i],
                confirmation_premium=source.close.iat[i+1],median=source.center.iat[i]))
            counts["confirmed"] += 1
    return events, dict(counts)


def worker():
    panel = None
    for line in sys.stdin:
        packet = json.loads(line)
        if panel is None:
            panel = Panel(packet["period"],symbols=["XAUUSD"])
        c = packet["candidate"]
        events,funnel = events_for(panel,c["rule"])
        if c["rule"] not in ("three_gold","premium_gate"):
            replay = Replay(panel)
            for e in events:
                e["outcomes"] = {k:replay.trade(e,c,d,s,True) for k,d,s in SCENARIOS}
            if panel.period == "transfer":
                price_ordered(replay,events,packet["dealer"])
        selected,rejected = select_events(events)
        print(json.dumps(summarize(events,selected,rejected,funnel,panel.daily),allow_nan=False),flush=True)


def transfer_arms(summary):
    rows = {r["candidate"]["rule"]: r for r in summary}
    out = []
    primary = rows["convergence"]
    if (primary["completed"] >= 30 and (primary["profit_factor"] or 0) >= 1.20 and
            all(m["net_r"]>0 for m in primary["monthly"].values()) and
            all(primary["scenarios"][k]["net_r"]>0 for k in ("5_stress","15_stress")) and
            all(primary["net_r"]>rows[k]["net_r"] for k in ("opposite","lagged"))):
        out.extend(ARMS[:3])
    p,b = rows["premium_gate"], rows["three_gold"]
    if (p["completed"]>=30 and p["net_r"]>b["net_r"] and (p["profit_factor"] or 0)>(b["profit_factor"] or 0)
            and p["scenarios"]["15_stress"]["net_r"]>b["scenarios"]["15_stress"]["net_r"]):
        out.extend(ARMS[3:])
    return out


def run(period):
    arms = ARMS if period=="discovery" else transfer_arms(json.loads((REPORT / "premium-discovery-summary.json").read_text()))
    if not arms:
        raise ValueError("No premium discovery survivor")
    pins = inputs(period)
    months,start,end = PERIODS[period]
    dealer = [r for r in json.loads((OUT/"data-manifest.json").read_text())["inputs"] if r["month"] in months and r["symbol"]=="XAUUSD"]
    for r in dealer:
        record = json.loads((CACHE/"quotes"/f"XAUUSD-{r['month']}.json").read_text())
        if any(record[k]!=r[k] for k in ("archive_sha256","rows_sha256")):
            raise ValueError("Changed dealer input")
    sources = dict(premium=pins, dealer=dealer, frozen=checksum(OUT/f"events-{period}.json.gz"))
    if period=="transfer":
        sources["frozen_ticks"]=checksum(OUT/"ticks-transfer.json.gz")
    dep = [HERE/s for s in ("premium_study.py","session_study.py","session_value.py","portfolio.py","score.py","flow_transfer_ticks.py","ticks.py")]
    dep.append(REPORT/"PREMIUM-PROTOCOL.md")
    bounds = [month_bounds(months[0])[0],month_bounds(months[-1])[1]]
    ctx = dict(adapter="mission-c-perpetual-premium-v1",stage=3,market="gold",development_utc=bounds,period=period,
        scoring=[start,end], data=sources,runtimes=dict(python=platform.python_version(),numpy=np.__version__,pandas=pd.__version__),
        code={**code_pins(),**{str(p.resolve().relative_to(Path.cwd())):checksum(p) for p in dep}})
    plan=dict(adapter=ctx["adapter"],mechanisms=list(arms),candidates=[dict(rule=a,hold=120,target=1.) for a in arms],
        development_utc=bounds,screen_gates=dict(min_completed=30,expectancy_above_r=0,min_pf=1.20))
    runs=screen_prepared(plan,CACHE,ctx,dict(period=period,dealer=dealer),[sys.executable,str(HERE/"premium_study.py"),"worker"])
    trials=[json.loads((CACHE/"runs"/(r["trial"]+".json")).read_text()) for r in runs["results"]]
    compressed(REPORT/f"premium-{period}.json.gz",dict(context=ctx,plan=runs["plan"],trials=trials))
    summary=[dict(candidate=t["candidate"],trial=t["trial"],**{k:v for k,v in t["result"].items()
             if k not in ("events","selected_ids","rejected","daily")}) for t in trials]
    atomic_json(REPORT/f"premium-{period}-summary.json",summary)
    for r in summary:
        print(r["candidate"]["rule"],r["wins"],r["completed"],r["profit_factor"],r["net_r"],r["scenarios"]["15_stress"]["net_r"])
    if period=="discovery":
        print("Advance",transfer_arms(summary))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("phase",choices=("discovery","transfer","worker"))
    phase=p.parse_args().phase
    if phase=="worker":
        worker()
    else:
        run(phase)
