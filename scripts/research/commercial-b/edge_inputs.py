"""Restore bounded dated contracts and first-observed perpetuals using the vendor's archival catalog."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path
import re
from urllib.error import HTTPError
from urllib.parse import urlencode
from xml.etree import ElementTree

import pandas as pd

from acquire import HERE, archive, atomic_json, checksum, claim_usage, materialize, read_json, source
from qualify import lock

S3 = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision"
PREFIX = "data/futures/um/monthly/klines/"
NS = {"s":"http://s3.amazonaws.com/doc/2006-03-01/"}
PERIODS = {"development":("2024-01","2025-01"),"transfer":("2025-01","2026-11")}


def spot_archive(symbol, month, store, prior):
    name = f"{symbol}-5m-{month}.zip"
    url = f"https://data.binance.vision/data/spot/monthly/klines/{symbol}/5m/{name}"
    record = dict(symbol=symbol,month=month,kind="spot5m",url=url)
    if prior:
        if prior["url"] != url:
            raise ValueError("Spot archive identity changed")
        if prior["status"] == "HTTP 404":
            return prior
        digest = prior["sha256"]
    else:
        try:
            parts=source(url+".CHECKSUM").decode().split()
        except HTTPError as exc:
            if exc.code == 404:
                return dict(record,status="HTTP 404")
            raise
        if len(parts)!=2 or parts[1].lstrip("*")!=name or not re.fullmatch("[0-9a-f]{64}",parts[0]):
            raise ValueError("Malformed spot checksum")
        digest=parts[0]
    begin=pd.Timestamp(month+"-01",tz="UTC")
    end=begin+pd.offsets.MonthBegin()
    materialize(dict(path=None,sha256=digest,hash_unit="archive",urls=[url],
                     start=begin.isoformat(),end_exclusive=end.isoformat()),store,fetch=True)
    return dict(record,status="verified",sha256=digest)


def maturities(stage):
    years=range(2023,2025) if stage=="development" else range(2025,2027)
    dates=[]
    for year in years:
        for month in (3,6,9,12):
            if year==2026 and month==12:
                continue
            last=(pd.Timestamp(year=year,month=month,day=1)+pd.offsets.MonthEnd()).date()
            dates.append(last-timedelta(days=(last.weekday()-4)%7))
    return dates


def restore_objects(store,target,jobs):
    jobs=sorted(set(jobs))
    pins={(r["symbol"],r["month"],r["kind"]):r for r in read_json(target)["objects"]} if target.exists() else {}
    def get(key):
        symbol, month, kind=key
        if kind=="spot5m":
            return spot_archive(symbol,month,store,pins.get(key))
        return archive(key,store,pins.get(key))
    with ThreadPoolExecutor(max_workers=10) as pool:
        records=list(pool.map(get,jobs))
    return records


def dated(store,stage):
    dates=maturities(stage)
    first=(dates[0]-timedelta(days=61)).replace(day=1).isoformat()
    end=(pd.Timestamp(dates[-1].replace(day=1))+pd.offsets.MonthBegin()).date().isoformat()
    claim_usage(store,"crypto",first+"T00:00:00Z",end+"T00:00:00Z","development","mission-B-dated-convergence")
    jobs=[]
    for expiry in dates:
        months=pd.period_range(expiry-timedelta(days=61),expiry,freq="M").astype(str)
        for sym in ("BTCUSDT","ETHUSDT"):
            for m in months:
                jobs.extend([(sym,m,"spot5m"),(sym+"_"+expiry.strftime("%y%m%d"),m,"klines")])
    target=HERE/f"dated-{stage}-inputs.json"
    rows=restore_objects(store,target,jobs)
    lock(target,dict(expiries=[d.isoformat() for d in dates],objects=rows,protocol_sha256=checksum(HERE/"NEW-EDGES.md")))
    print(stage,"dated",sum(x["status"]=="verified" for x in rows),"of",len(rows),flush=True)


def listing(prefix,**options):
    url=S3+"?"+urlencode({"list-type":"2","prefix":prefix,**options})
    return ElementTree.fromstring(source(url))


def catalog(store):
    receipt=HERE/"issue-catalog.json"
    if receipt.exists():
        return read_json(receipt)
    folders=[]
    token={}
    while True:
        xml=listing(PREFIX,delimiter="/",**token)
        folders.extend(p.text.removeprefix(PREFIX).rstrip("/") for p in xml.findall("s:CommonPrefixes/s:Prefix",NS))
        if xml.findtext("s:IsTruncated",namespaces=NS)!="true":
            break
        token={"continuation-token":xml.findtext("s:NextContinuationToken",namespaces=NS)}
    symbols=sorted({s for s in folders if re.fullmatch("[A-Z0-9]+USDT",s)})
    def earliest(symbol):
        xml=listing(PREFIX+symbol+"/5m/",**{"max-keys":1})
        key=xml.findtext("s:Contents/s:Key",namespaces=NS)
        if key is None:
            return dict(symbol=symbol,kind="missing_5m")
        match=re.fullmatch(re.escape(PREFIX+symbol+"/5m/"+symbol)+"-5m-([0-9]{4}-[0-9]{2})[.]zip",key)
        if not match:
            raise ValueError(f"Unexpected first archive {key}")
        month=match[1]
        if month>="2026-11":
            return dict(symbol=symbol,kind="outside_declared_end")
        return dict(symbol=symbol,kind="first_archive",month=month,first_key=key)
    with ThreadPoolExecutor(max_workers=12) as pool:
        rows=list(pool.map(earliest,symbols))
    result=dict(catalog=S3,prefix=PREFIX,all_folders=len(set(folders)),eligible_ascii_usdt=len(symbols),rows=rows)
    lock(receipt,result)
    print("Cataloged",len(symbols),"historical USDT perpetual prefixes",flush=True)
    return result


def issues(store,stage):
    if stage=="transfer":
        path=HERE/"issue-development.json.gz"
        from profit_first import book
        if not path.exists() or not book(path.name)["advance"]:
            raise ValueError("Later new-issue inputs require a profitable standalone development pass")
    start,end=PERIODS[stage]
    claim_usage(store,"crypto",start+"-01T00:00:00Z",end+"-01T00:00:00Z","development","mission-B-new-issue")
    universe=catalog(store)
    rows=[r for r in universe["rows"] if r["kind"]=="first_archive" and start<=r["month"]<end]
    jobs=[]
    for r in rows:
        for month in (r["month"],str(pd.Period(r["month"],freq="M")+1)):
            if month<end:
                jobs.extend((r["symbol"],month,k) for k in ("klines","fundingRate"))
    target=HERE/f"issue-{stage}-inputs.json"
    records=restore_objects(store,target,jobs)
    lock(target,dict(first_observed=rows,objects=records,catalog_sha256=checksum(HERE/"issue-catalog.json"),
                     protocol_sha256=checksum(HERE/"NEW-EDGES.md")))
    print(stage,len(rows),"first contract months;",sum(x["status"]=="verified" for x in records),"of",len(records),"objects",flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("idea",choices=("dated","issues"))
    p.add_argument("stage",choices=PERIODS)
    p.add_argument("--store",type=Path,required=True)
    a=p.parse_args()
    (dated if a.idea=="dated" else issues)(a.store.resolve(),a.stage)
