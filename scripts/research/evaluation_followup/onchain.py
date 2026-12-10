"""Screen finalized Aave V3 ETH collateral transfers against the costed ETH perpetual."""
import argparse
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from copy import copy
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import numpy as np
import pandas as pd

from paths import OUT, STORE
from data import atomic_json, checksum, claim_usage, read_json
from evaluation_replay import HOUR, features, identity, market, packed
from position_screen import measure, nominate
from screen import eligible

POOL="0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2"
TOPIC="0xe413a321e8681d831f4dbccbca790d2952b56f977908e45be37335533e005286"
COLLATERAL=("0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2","0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0")
DEBT={"0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48":6,"0xdac17f958d2ee523a2206206994597c13d831ec7":6,
      "0x6b175474e89094c44da98b954eedeac495271d0f":18}
INDEXER="https://api.routescan.io/v2/network/mainnet/evm/1/etherscan/api"
NODE="https://ethereum-rpc.publicnode.com"
FALLBACK_NODES=("https://eth.drpc.org","https://gateway.tenderly.co/public/mainnet")
RANGES={"train":("2024-12-01","2026-01-01"),"internal":("2025-12-01","2026-11-01"),
        "prior":("2023-12-01","2024-10-01")}


def fetch_json(url):
    cache=STORE/"aave-ethereum"/hashlib.sha256(url.encode()).hexdigest()
    if not cache.exists():
        cache.parent.mkdir(parents=True,exist_ok=True)
        for attempt in range(4):
            try:
                with urlopen(Request(url,headers={"User-Agent":"Mozilla/5.0","Accept":"application/json"}),timeout=35) as response:
                    raw=response.read()
                packet=json.loads(raw)
                if packet.get("status")!="1" and packet.get("message","").lower()!="no records found":
                    raise ValueError(str(packet)[:220])
                tmp=cache.with_suffix(".partial")
                tmp.write_bytes(raw)
                tmp.replace(cache)
                break
            except (OSError,ValueError) as exc:
                if attempt==3:
                    raise ValueError(f"Archive read failed at {url}: {exc}") from exc
                time.sleep(1+attempt)
    return json.loads(cache.read_bytes())["result"]


def first_block(stamp):
    args=urlencode(dict(module="block",action="getblocknobytime",timestamp=stamp,closest="after"))
    height=int(fetch_json(INDEXER+"?"+args))
    times=[int(rpc("eth_getBlockByNumber",[hex(n),False])["timestamp"],16) for n in (height-1,height)]
    if not times[0]<stamp<=times[1]:
        raise ValueError("Indexer block boundary differs from the mainnet node")
    return height


def rpc(method,params,node=NODE):
    body=json.dumps(dict(jsonrpc="2.0",id=1,method=method,params=params)).encode()
    packet=Request(node,data=body,headers={"Content-Type":"application/json","User-Agent":"Mozilla/5.0"})
    for attempt in range(4):
        try:
            with urlopen(packet,timeout=25) as resp:
                return json.load(resp)["result"]
        except (OSError,KeyError) as exc:
            if attempt==3:
                raise ValueError("Independent mainnet RPC verification failed") from exc
            time.sleep(2+attempt)


def normalized(log):
    if log["address"].lower()!=POOL or log["topics"][0].lower()!=TOPIC or len(log["topics"])!=4:
        raise ValueError("Unexpected Aave pool event")
    topics=log["topics"]
    collateral="0x"+topics[1][-40:].lower()
    debt="0x"+topics[2][-40:].lower()
    if collateral not in COLLATERAL or debt not in DEBT:
        return None
    raw=log["data"][2:]
    if len(raw)!=4*64:
        raise ValueError("Invalid canonical liquidation payload")
    paid,units,_,receive=(int(raw[i:i+64],16) for i in range(0,len(raw),64))
    return dict(tx=log["transactionHash"].lower(),index=int(log["logIndex"],16),block=int(log["blockNumber"],16),
                timestamp=int(log["timeStamp"],16),collateral=collateral,debt=debt,paid_units=str(paid),
                collateral_units=str(units),receive_a_token=bool(receive))


@lru_cache(maxsize=512)
def transaction(tx):
    for node in (NODE,*FALLBACK_NODES):
        try:
            receipt=rpc("eth_getTransactionReceipt",[tx],node)
            if receipt and receipt.get("transactionHash","").lower()==tx.lower():
                return receipt
        except ValueError:
            continue
    raise ValueError(f"A canonical transaction receipt is required for {tx}")


def event_range(start,end):
    params=dict(module="logs",action="getLogs",fromBlock=start,toBlock=end,address=POOL,topic0=TOPIC)
    page=fetch_json(INDEXER+"?"+urlencode(params))
    if not isinstance(page,list):
        raise ValueError("Unexpected indexer reply")
    if len(page)>=100:
        if start==end:
            raise ValueError("A single block saturates an indexer page")
        mid=(start+end)//2
        left,lc=event_range(start,mid)
        right,rc=event_range(mid+1,end)
        return left+right,lc+rc
    events,excluded=[],[]
    for raw in page:
        if ("0x"+raw["topics"][1][-40:].lower() not in COLLATERAL or
                "0x"+raw["topics"][2][-40:].lower() not in DEBT):
            continue
        if not raw.get("data") or not raw.get("blockHash"):
            block=rpc("eth_getBlockByNumber",[raw["blockNumber"],False])
            if raw["transactionHash"].lower() not in {tx.lower() for tx in block["transactions"]}:
                excluded.append(dict(tx=raw["transactionHash"],index=int(raw["logIndex"],16),
                                     indexed_block=int(raw["blockNumber"],16),canonical_hash=block["hash"],
                                     reason="transaction absent at indexed height"))
                continue
            tx=transaction(raw["transactionHash"])
            if int(tx["blockNumber"],16)!=int(raw["blockNumber"],16):
                excluded.append(dict(tx=raw["transactionHash"],index=int(raw["logIndex"],16),
                                     indexed_block=int(raw["blockNumber"],16),canonical_block=int(tx["blockNumber"],16),
                                     canonical_hash=tx["blockHash"]))
                continue
            event=next((r for r in tx["logs"] if int(r["logIndex"],16)==int(raw["logIndex"],16)),None)
            if event is None or event["topics"]!=raw["topics"] or event["address"].lower()!=POOL:
                raise ValueError("Incomplete log at matching canonical height")
            raw=dict(event,timeStamp=raw["timeStamp"])
        row=normalized(raw)
        if row is None:
            continue
        block_hash=raw.get("blockHash")
        if not isinstance(block_hash,str) or len(block_hash)!=66 or int(block_hash,16)==0:
            raise ValueError("Missing finalized block hash")
        if not start<=row["block"]<=end:
            raise ValueError("Out-of-range log")
        events.append(dict(row,block_hash=block_hash))
    return events,[dict(first=start,last=end,pool_logs=len(page),selected=len(events),orphaned=excluded)]


def restore(window):
    if window!="train" and not read_json(OUT/"onchain-freeze.json")["candidates"]:
        raise ValueError("No on-chain discovery nominee")
    a,b=RANGES[window]
    claim_usage(STORE,"crypto",a+"T00:00:00Z",b+"T00:00:00Z","development","evaluation-aave-ethereum")
    months=pd.date_range(a,b,freq="MS",tz="UTC")
    with ThreadPoolExecutor(3) as pool:
        boundaries=list(pool.map(first_block,[int(x.timestamp()) for x in months]))
    def month(item):
        i,(lo,hi)=item
        logs,pages=event_range(lo,hi-1)
        if any(not months[i].timestamp()<=r["timestamp"]<months[i+1].timestamp() for r in logs):
            raise ValueError("Event timestamp outside declared calendar month")
        print(str(months[i].date()),len(logs),"matched transfers",flush=True)
        return sorted(logs,key=lambda r:(r["block"],r["index"])),pages
    all_logs,pages=[],[]
    with ThreadPoolExecutor(3) as pool:
        for logs,segments in pool.map(month,enumerate(zip(boundaries,boundaries[1:]))):
            all_logs.extend(logs)
            pages.extend(segments)
    if len({(r["tx"],r["index"]) for r in all_logs})!=len(all_logs):
        raise ValueError("Duplicate chain event identity")
    audited=[]
    for row in all_logs[::max(1,len(all_logs)//12)]:
        tx=transaction(row["tx"])
        expected=next(r for r in tx["logs"] if int(r["logIndex"],16)==row["index"])
        decoded=normalized(dict(expected,timeStamp=hex(row["timestamp"])))
        if decoded!={k:v for k,v in row.items() if k!="block_hash"} or tx["blockHash"]!=row["block_hash"]:
            raise ValueError("Independent Ethereum transaction receipt mismatch")
        audited.append([row["tx"],row["index"]])
    packet=dict(window=window,start=a,end_exclusive=b,chain_id=1,pool=POOL,topic=TOPIC,indexer=INDEXER,nodes=(NODE,*FALLBACK_NODES),audited=audited,
                first_block=boundaries[0],end_block_exclusive=boundaries[-1],pages=pages,events=all_logs)
    path=OUT/f"onchain-{window}-events.json.gz"
    if path.exists() and read_json(path)!=json.loads(json.dumps(packet)):
        raise ValueError("Finalized on-chain archive changed")
    packed(path,packet)


def forced_hours(events,clock):
    by_hour={}
    for row in events:
        hour=row["timestamp"]//HOUR*HOUR
        by_hour[hour]=by_hour.get(hour,0.)+int(row["paid_units"])/10**DEBT[row["debt"]]
    prior=deque()
    large=set()
    for at in clock:
        while prior and prior[0][0]<at-30*24*HOUR:
            prior.popleft()
        amount=by_hour.get(at,0.)
        if amount:
            cutoff=max(25000.,float(np.quantile([r[1] for r in prior],.9))) if len(prior)>=8 else 25000.
            if amount>=cutoff:
                large.add(int(at))
            prior.append((at,amount))
    return large


def run(window):
    path=OUT/f"onchain-{window}-events.json.gz"
    events=read_json(path)["events"]
    tape,dates,src=market(window)
    panel=features(tape)
    large=forced_hours(events,panel.clock)
    candidates=([dict(family=f,tier=0,id=f+"."+label,exit=label,reward=reward,hours=h,width=2.2)
                 for f in ("rebound","spillover") for label,reward,h in (("fast",1.5,24),("runner",3.,72))]
                if window=="train" else read_json(OUT/"onchain-freeze.json")["candidates"])
    rows=[]
    for spec in candidates:
        side=1 if spec["family"]=="rebound" else -1
        direction=panel.p["close"]*0.
        for at in large:
            confirmation=at+HOUR
            b=tape.trade["ETHUSDT"].get(confirmation)
            if b and side*(b["c"]-b["o"])>0:
                direction.at[confirmation,"ETHUSDT"]=side
        selected=copy(panel)
        selected.directions=lambda family,tier:direction
        result=measure(selected,spec,dates,window=="internal")
        row=dict(candidate=spec,result=result)
        row["development_gate"]=eligible(row)
        rows.append(row)
        print(window,spec["id"],result["completed"],round(result["net_r"],2),round(result["adverse"]["net_r"],2),row["development_gate"])
    output=OUT/f"onchain-{window}-screen.json.gz"
    ident=identity([Path(__file__),Path(__file__).with_name("position_screen.py"),path,OUT/"ONCHAIN.md"])
    packed(output,dict(identity=ident,perpetual_inputs=src,large_hours=sorted(large),rows=rows))
    if window=="train":
        atomic_json(OUT/"onchain-freeze.json",dict(candidates=nominate(rows),development_sha256=checksum(output)))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=RANGES,required=True)
    parser.add_argument("--fetch",action="store_true")
    args=parser.parse_args()
    (restore if args.fetch else run)(args.window)
