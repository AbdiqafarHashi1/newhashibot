"""Source-pinned L1 audit on the public first-day subset of the two locked event ledgers."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime,timezone
from pathlib import Path
import shutil
import tempfile
from urllib.error import HTTPError
from urllib.request import urlopen

import numpy as np
import pandas as pd

from acquire import HERE, checksum, claim_usage, read_json
from panel import DAY,FIVE,load_panel,stamp
from qualify import lock
from run import write_gz

LIMIT=1000.
def rows_for_audit():
    items=[]
    for arm in ("discovery","selection","transfer"):
        for study,book in (("premium",read_json(HERE/f"{arm}-chosen.json.gz")),
                           ("spot",read_json(HERE/f"spot-flow-{arm}.json.gz")[0] if arm!="discovery" else None)):
            if book is None:
                # The extension's discovery file contains every trial's scores, not a selected-trade ledger.
                continue
            for row in book["ledger"]:
                t=datetime.fromtimestamp(row["confirmed_at"]/1000,tz=timezone.utc)
                if t.day==1:
                    items.append((study,arm,t.date().isoformat(),row))
    return items


def restore(scope,store,pin,kind="quotes"):
    day,symbol=scope
    if kind not in ("quotes","trades"):
        raise ValueError("Unsupported archive kind")
    url=f"https://datasets.tardis.dev/v1/binance-futures/{kind}/{day.replace('-','/')}/{symbol}.csv.gz"
    t=pd.Timestamp(day,tz="UTC")
    claim_usage(store,"crypto",t.strftime("%Y-%m-%dT00:00:00Z"),(t+pd.Timedelta(days=1)).strftime("%Y-%m-%dT00:00:00Z"),
                "development","mission-B-frozen-quote-audit" if kind=="quotes" else "mission-B-sweep-trades")
    folder=store/("quote-audit" if kind=="quotes" else "sweep-trades");folder.mkdir(exist_ok=True,parents=True)
    path=folder/f"{day}-{symbol}.csv.gz"
    if pin and pin["url"]!=url:
        raise ValueError("Changed quote scope")
    if pin and pin["status"]!="verified":
        return pin
    if not path.exists():
        with tempfile.NamedTemporaryFile(dir=folder,delete=False) as f:
            tmp=Path(f.name)
            try:
                with urlopen(url,timeout=90) as response:
                    if response.status!=200:
                        raise ValueError(f"Incomplete quote response {response.status}")
                    shutil.copyfileobj(response,f)
            except HTTPError as e:
                if e.code not in (404,401,403):
                    raise
                tmp.unlink(missing_ok=True)
                return dict(date=day,symbol=symbol,url=url,status=f"HTTP {e.code}")
        try:
            if pin and checksum(tmp)!=pin["sha256"]:
                raise ValueError("Quote hash mismatch")
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)
    digest=checksum(path)
    if pin and digest!=pin["sha256"]:
        raise ValueError("Quote hash mismatch")
    return dict(date=day,symbol=symbol,url=url,status="verified",sha256=digest)


def quotes(path,symbol,day):
    d=pd.read_csv(path,usecols=["exchange","symbol","timestamp","local_timestamp","bid_amount","ask_amount","bid_price","ask_price"])
    if not (d.symbol.eq(symbol).all() and d.exchange.eq("binance-futures").all()):
        raise ValueError("Wrong L1 source")
    t=d.local_timestamp.to_numpy()
    if not np.all(np.diff(t)>=0):
        raise ValueError("Out-of-order receiver clock")
    start=stamp(day)*1000
    observed=(t>=start)&(t<start+DAY*1000)
    d=d.loc[observed]
    return {k:d[k].to_numpy() for k in d if k not in ("symbol","exchange")}


def valid_quotes(q):
    valid=np.isfinite(q["bid_price"])&np.isfinite(q["ask_price"])&(q["bid_price"]>0)&(q["ask_price"]>=q["bid_price"])
    return valid&(q["bid_amount"]>0)&(q["ask_amount"]>0)&(np.abs(q["local_timestamp"]-q["timestamp"])<=2_000_000)


def score(q,e,day,lag,funding,tape_start,horizon_hours=24,valid=None):
    side=e["side"]; times=q["local_timestamp"]
    start=e["confirmed_at"]*1000;requested=start+lag*60_000_000
    a,b=times.searchsorted([start,requested])
    if b>=len(times) or times[b]-requested>2_000_000:
        return dict(status="arrival_unobserved")
    buy='ask' if side==1 else 'bid'; sell='bid' if side==1 else 'ask'
    entry=float(q[buy+"_price"][b]);exit_side=q[sell+"_price"]
    # Unknown quote rows interrupt the path. Local and exchange clock skew can be slightly negative.
    if valid is None:
        valid=valid_quotes(q)
    if not valid[a:b+1].all() or times[a]-start>60_000_000 or np.any(np.diff(times[a:b+1])>60_000_000):
        return dict(status="arrival_path_unknown")
    if np.any(side*(exit_side[a:b+1]-e["stop"])<=0):
        return dict(status="invalidated_before_entry")
    if np.any(side*(exit_side[a:b+1]-e["target"])>=0):
        return dict(status="front_run_before_entry")
    if not e["entry_min"]<=entry<=e["entry_max"]:
        return dict(status="outside_entry_zone")
    units=LIMIT/entry
    if q[buy+"_amount"][b]<units:
        return dict(status="insufficient_entry_size")
    candle=e["arrivals"][str(lag)]
    receipt=dict(entry=entry,arrival_local_us=int(times[b]),arrival_delay_ms=(times[b]-start)/1000.,
                 quoted_spread_bps=float(2e4*(q["ask_price"][b]-q["bid_price"][b])/(q["ask_price"][b]+q["bid_price"][b])),
                 adverse_vs_candle_entry_bps=side*(entry/candle["entry"]-1)*1e4 if "entry" in candle else None)
    risk=abs(e["price"]-e["stop"])
    horizon=start+horizon_hours*3600_000_000
    limit=min(len(times),int(times.searchsorted(horizon))+1)
    stop=(side*(exit_side[b:limit]-e["stop"])<=0)
    target=(side*(exit_side[b:limit]-e["target"])>=0)
    gaps=np.r_[False,np.diff(times[b:limit])>60_000_000]|~valid[b:limit]
    exits=np.flatnonzero(stop|target|gaps|(times[b:limit]>=horizon))
    if not len(exits):
        return dict(receipt,status="open_at_quote_boundary")
    j=int(exits[0]);idx=b+j
    if gaps[j]:
        return dict(receipt,status="open_quote_gap")
    if q[sell+"_amount"][idx]<units:
        return dict(receipt,status="exit_size_unknown")
    exit_price=float(e["target"] if target[j] and not stop[j] else exit_side[idx])
    begin=(int(times[b])//1000-tape_start)//FIVE
    finish=(int(times[idx])//1000-tape_start)//FIVE
    carry=funding[begin+1:finish+1]
    if not np.isfinite(carry).all():
        return dict(receipt,status="funding_unknown")
    gross=side*(exit_price-entry)/risk
    return dict(receipt,status="stop" if stop[j] else "target" if target[j] else "time_exit",
                exit=exit_price,closed_local_us=int(times[idx]),gross_r=gross,
                net_r={str(fee):float(gross-side*carry.sum()/risk-fee/1e4*(entry+exit_price)/risk) for fee in (5,15)})


def main(store):
    wanted=rows_for_audit()
    from spot_flow import prepare,FOLDS
    from subscriber import evaluate
    # Reconstruct precisely the selected extension rule on discovery even when it was a later diagnostic.
    p,strategies=prepare(store,"discovery")
    cfgs=read_json(HERE/"spot-flow-transfer-lock.json")["configs"]
    _,ledger=evaluate(p,strategies,cfgs,"discovery",ledger=True,interval=FOLDS["discovery"])
    for e in ledger:
        dt=datetime.fromtimestamp(e["confirmed_at"]/1000,tz=timezone.utc)
        if dt.day==1:
            e["arrivals"]={str(k):v for k,v in e["arrivals"].items()}
            wanted.append(("spot","discovery",dt.date().isoformat(),e))
    scopes=sorted({(d,e["symbol"]) for _,_,d,e in wanted})
    target=HERE/"quote-inputs.json"
    pins={(r["date"],r["symbol"]):r for r in read_json(target)} if target.exists() else {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        records=list(pool.map(lambda s:restore(s,store,pins.get(s)),scopes))
    lock(target,records)
    old=load_panel(store,"2025-12-01")
    extension=read_json(HERE/"spot-flow-inputs.json")["later"]
    later=load_panel(store,"2026-03-01",{**extension,"archives":[r for r in extension["archives"] if r["kind"]!="spot"]})
    out=[]
    for r in records:
        day,s=r["date"],r["symbol"];q=None
        if r["status"]=="verified":
            q=quotes(store/"quote-audit"/f"{day}-{s}.csv.gz",s,day)
        for study,fold,d,e in wanted:
            if day!=d or s!=e["symbol"]:
                continue
            tape=old if d<"2025-12-01" else later
            out.append(dict(study=study,fold=fold,signal_id=e["signal_id"],day=d,symbol=s,
                        arrivals={l:score(q,e,d,l,tape.funding[s],tape.start) if q is not None else
                        dict(status=r["status"]) for l in (0,5,15)}))
    write_gz(HERE/"quote-audit.json.gz",dict(inputs_sha256=checksum(target),notional_usdt=LIMIT,events=out))
    for lag in (0,5,15):
        print(lag,dict(Counter(x["arrivals"][lag]["status"] for x in out)))
    print(len(records),"quote days/contracts,",len(out),"opportunities")


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--store",required=True,type=Path)
    main(p.parse_args().store)
