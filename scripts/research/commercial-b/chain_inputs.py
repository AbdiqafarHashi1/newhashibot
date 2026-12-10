"""Pin a lagged hash-rate series and derive execution base-fee burn directly from Ethereum blocks."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
from pathlib import Path
import re
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from xml.etree import ElementTree

import pandas as pd

from acquire import HERE, atomic_json, checksum, claim_usage, read_json, source
from profit_first import book
from qualify import lock

BUCKET="https://aws-public-blockchain.s3.amazonaws.com"
NS={"s":"http://s3.amazonaws.com/doc/2006-03-01/"}
DATES={"development":("2022-10-01","2025-01-01"),"transfer":("2024-10-01","2026-10-01")}


def retained_days():
    verified={}
    paths=[HERE/"chain-ETH-verified-blocks.json.gz", *sorted(HERE.glob("chain-ETH-blocks-*.json.gz"))]
    for path in paths:
        if not path.exists():
            continue
        for row in book(path.name)["days"]:
            prior=verified.get(row["day"])
            if prior is not None and prior!=row:
                raise ValueError(f"Conflicting block histories for {row['day']}")
            verified[row["day"]]=row
    return verified


class ColumnReader(io.RawIOBase):
    """Seekable HTTPS byte ranges, checked against one immutable listed object identity."""
    def __init__(self,obj):
        self.obj=obj
        self.pos=0
    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos
    def seek(self,offset,whence=0):
        self.pos=offset if whence==0 else self.pos+offset if whence==1 else self.obj["bytes"]+offset
        if self.pos<0:
            raise ValueError("Negative Parquet position")
        return self.pos
    def read(self,size=-1):
        remaining=self.obj["bytes"]-self.pos
        size=remaining if size<0 else min(size,remaining)
        if size<=0: return b""
        at,end=self.pos,self.pos+size-1
        headers={"Range":f"bytes={at}-{end}","If-Match":self.obj["etag"]}
        for attempt in range(3):
            host=BUCKET if attempt!=1 else "https://aws-public-blockchain.s3.us-east-2.amazonaws.com"
            request=Request(host+"/"+quote(self.obj["key"],safe="/="),headers=headers)
            try:
                with urlopen(request,timeout=30) as r:
                    if (r.status!=206 or r.headers.get("Content-Range")!=f"bytes {at}-{end}/{self.obj['bytes']}" or
                            r.headers.get("ETag")!=self.obj["etag"]):
                        raise ValueError("Unverified Ethereum block byte range")
                    data=r.read()
                if len(data)!=size: raise ValueError("Truncated Ethereum block columns")
                self.pos+=size
                return data
            except OSError:
                if attempt==2: raise
                sleep(.5*(attempt+1))


def inventory(month):
    prefix=f"v1.0/eth/blocks/date={month}"
    query="/?"+urlencode({"list-type":"2","prefix":prefix})
    try:
        response=source(BUCKET+query)
    except OSError:
        response=source("https://aws-public-blockchain.s3.us-east-2.amazonaws.com"+query)
    xml=ElementTree.fromstring(response)
    if xml.findtext("s:IsTruncated",namespaces=NS)=="true":
        raise ValueError("Incomplete monthly Ethereum catalog")
    result=[]
    for obj in xml.findall("s:Contents",NS):
        key=obj.findtext("s:Key",namespaces=NS)
        if key.endswith(".parquet"):
            result.append(dict(key=key,date=key.split("date=",1)[1].split("/",1)[0],
                               bytes=int(obj.findtext("s:Size",namespaces=NS)),etag=obj.findtext("s:ETag",namespaces=NS)))
    return result


def ethereum_day(cache,day,objects):
    import pyarrow.parquet as pq
    fn=cache/(hashlib.sha256(json.dumps(objects,sort_keys=True).encode()).hexdigest()+".json")
    if fn.exists():
        return read_json(fn)
    if not objects:
        return dict(day=day,status="missing_partition")
    rows=[]
    for obj in objects:
        with ColumnReader(obj) as f:
            table=pq.ParquetFile(f).read(columns=["number","timestamp","base_fee_per_gas","gas_used"],use_threads=False)
        data=table.to_pandas()
        seconds=pd.to_datetime(data.timestamp,utc=True).astype("datetime64[ns, UTC]").astype("int64")//10**9
        rows.extend(zip(map(int,data.number),map(int,seconds),map(int,data.base_fee_per_gas),map(int,data.gas_used)))
    rows.sort()
    start=int(pd.Timestamp(day,tz="UTC").timestamp())
    if not all(start<=t<start+86400 and fee>=0 and gas>=0 and
               (i==0 or (n==rows[i-1][0]+1 and t>rows[i-1][1])) for i,(n,t,fee,gas) in enumerate(rows)):
        raise ValueError(f"Noncanonical Ethereum block sequence for {day}")
    h=hashlib.sha256()
    for n,t,fee,gas in rows:
        h.update(f"{n},{t},{fee},{gas}\n".encode())
    result=dict(day=day,status="verified",blocks=len(rows),first=rows[0][0],last=rows[-1][0],
                burn_wei=str(sum(fee*gas for _,_,fee,gas in rows)),columns_sha256=h.hexdigest(),objects=objects)
    atomic_json(fn,result)
    return result


def acquire(store,stage,asset):
    first,last=DATES[stage]
    if stage=="transfer":
        single=f"chain-{asset}-development.json.gz"
        decision=single if (HERE/single).exists() else "chain-development.json.gz"
        if asset not in book(decision)["advance"]:
            raise ValueError("Only a passing standalone network rule may open transfer inputs")
    claim_usage(store,"crypto",first+"T00:00:00Z",last+"T00:00:00Z","development","mission-B-chain-state")
    output=HERE/f"chain-{asset}-{stage}-inputs.json"
    days=pd.date_range(first,last,freq="D",inclusive="left").strftime("%Y-%m-%d").tolist()
    if asset=="BTC":
        u="https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?"+urlencode(dict(assets="btc",metrics="HashRate",
            start_time=first,end_time=days[-1],frequency="1d",page_size=10000))
        if output.exists():
            prior=read_json(output)
            if prior["url"]!=u: raise ValueError("Changed BTC input identity")
            return
        payload=source(u)
        data=json.loads(payload)
        values={x["time"][:10]:x["HashRate"] for x in data["data"] if x["asset"]=="btc"}
        if sorted(values)!=days or len(values)!=len(data["data"]) or data.get("next_page_url"):
            raise ValueError("Incomplete Bitcoin network history")
        lock(output,dict(url=u,payload_sha256=hashlib.sha256(payload).hexdigest(),hash_rate=values))
    else:
        known=read_json(output)["days"] if output.exists() else None
        months=sorted({d[:7] for d in days})
        cache=store/"ethereum-burn"
        cache.mkdir(exist_ok=True)
        saved=retained_days()
        for row in (known or []):
            if row["day"] in saved and saved[row["day"]]!=row:
                raise ValueError("Complete source disagrees with a retained partition")
            saved[row["day"]]=row
        def catalog_month(month):
            path=cache/f"catalog-{month}.json"
            if not path.exists():
                atomic_json(path,inventory(month))
            return read_json(path)
        def extract(job):
            day,items=job
            try:
                return ethereum_day(cache,day,items)
            except (HTTPError,URLError,TimeoutError) as e:
                return dict(day=day,status="archive_request_failed",error=str(e),objects=items)
        values=[]
        with ThreadPoolExecutor(max_workers=8) as pool:
            for month in months:
                needed=[d for d in days if d.startswith(month)]
                by_day={d:saved[d].get("objects",[]) for d in needed if d in saved}
                if len(by_day)!=len(needed):
                    try:
                        objects=catalog_month(month)
                    except (HTTPError,URLError,TimeoutError) as e:
                        values.extend(dict(day=d,status="catalog_request_failed",error=str(e)) for d in needed if d not in saved)
                        values.extend(saved[d] for d in needed if d in saved)
                        continue
                    for obj in objects:
                        if obj["date"] not in saved:
                            by_day.setdefault(obj["date"],[]).append(obj)
                values.extend(saved[d] for d in needed if d in saved)
                values.extend(pool.map(extract,[(d,by_day.get(d,[])) for d in needed if d not in saved]))
                print("Checked partitions through",month,flush=True)
        values.sort(key=lambda r:r["day"])
        unavailable=[r for r in values if r["status"]!="verified"]
        if unavailable:
            atomic_json(cache/f"incomplete-{stage}.json",dict(missing=unavailable,total=len(values)))
            raise ValueError(f"{len(unavailable)} Ethereum dates unavailable. Verified partitions are cached and later scoring is closed.")
        for prev,current in zip(values,values[1:]):
            if prev["status"]==current["status"]=="verified" and prev["last"]+1!=current["first"]:
                raise ValueError("Missing Ethereum boundary blocks")
        lock(output,dict(source=BUCKET,calculation="sum(base_fee_per_gas * gas_used), execution layer wei",days=values))
    print(asset,stage,len(days),"daily observations",flush=True)


def checkpoint(store):
    from run import write_gz
    dates=pd.date_range(*DATES["development"],freq="D",inclusive="left").strftime("%Y-%m-%d").tolist()
    daily=retained_days()
    for f in (store/"ethereum-burn").glob("*.json"):
        if not re.fullmatch(r"[a-f0-9]{64}",f.stem):
            continue
        item=read_json(f)
        if item["day"] in dates and item["status"]=="verified":
            if item["day"] in daily and daily[item["day"]]!=item:
                raise ValueError("Cached Ethereum day differs from retained history")
            daily[item["day"]]=item
    matched=[daily[d] for d in dates if d in daily]
    missing=[d for d in dates if d not in daily]
    if not matched or not missing:
        raise ValueError("A partial checkpoint requires observed and unavailable days")
    first=HERE/"chain-ETH-verified-blocks.json.gz"
    path=first if not first.exists() or len(book(first.name)["days"])==len(matched) else HERE/f"chain-ETH-blocks-{len(matched):04d}.json.gz"
    write_gz(path,dict(days=matched,requested=len(dates),
             first_missing=missing[0],missing_days=missing,stage="partial_development_inputs_only"))
    print(path.name,len(matched),"verified days;",len(missing),"missing; first",missing[0],flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage",choices=DATES)
    p.add_argument("asset",choices=("BTC","ETH"))
    p.add_argument("--store",type=Path,required=True)
    p.add_argument("--checkpoint",action="store_true")
    a=p.parse_args()
    if a.checkpoint and (a.asset,a.stage)!=("ETH","development"):
        p.error("A partial checkpoint is supported for development Ethereum blocks")
    checkpoint(a.store) if a.checkpoint else acquire(a.store,a.stage,a.asset)
