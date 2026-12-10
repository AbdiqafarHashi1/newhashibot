"""Bound same-transaction WETH selling on two registered Uniswap V3 pools."""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
from urllib.parse import urlencode

from paths import OUT,STORE
from data import atomic_json,checksum,claim_usage,read_json
from onchain import COLLATERAL,INDEXER,NODE,FALLBACK_NODES,fetch_json,rpc,transaction

USDC="0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"
WETH=COLLATERAL[0]
FACTORY="0x1f98431c8ad98523631ae4a59f267346ea31f984"
POOLS={500:"0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640",3000:"0x8ad599c3a0ff1de082011efddc58f1908eb6e6d8"}
SWAP="0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67"
YEAR_START=1735689600
DAY=86400


def call(address,payload,block):
    for node in (*FALLBACK_NODES,NODE):
        try:
            response=rpc("eth_call",[dict(to=address,data=payload),hex(block)],node)
            if isinstance(response,str) and len(response)==66:
                return response
        except ValueError:
            continue
    raise ValueError(f"Historical contract binding failed for {address}")


def registered(block):
    found=[]
    for fee,pool in POOLS.items():
        args=USDC[2:].zfill(64)+WETH[2:].zfill(64)+f"{fee:064x}"
        actual="0x"+call(FACTORY,"0x1698ee82"+args,block)[-40:].lower()
        tokens=["0x"+call(pool,fn,block)[-40:].lower() for fn in ("0x0dfe1681","0xd21220a7")]
        actual_fee=int(call(pool,"0xddca3f43",block),16)
        if (actual,tokens,actual_fee)!=(pool,[USDC,WETH],fee):
            raise ValueError("Unexpected Ethereum pool, token order or fee tier")
        found.append(dict(pool=pool,tokens=tokens,fee=fee,block=block,factory=FACTORY))
    return found


def signed(word):
    units=int(word,16)
    return units-(1<<256) if units>=1<<255 else units


def ranged_swaps(pool,lo,hi):
    args=dict(module="logs",action="getLogs",fromBlock=lo,toBlock=hi,address=pool,topic0=SWAP,page=1,offset=1000)
    url=INDEXER+"?"+urlencode(args)
    try:
        rows=fetch_json(url)
    except ValueError:
        params=[dict(address=pool,fromBlock=hex(lo),toBlock=hex(hi),topics=[SWAP])]
        for node in (*FALLBACK_NODES,NODE):
            try:
                rows=rpc("eth_getLogs",params,node)
                url=f"{node}#eth_getLogs/{pool}/{lo}/{hi}"
                break
            except ValueError:
                continue
        else:
            raise
    if not isinstance(rows,list):
        raise ValueError("Unexpected Swap response")
    if len(rows)>=1000:
        if lo==hi:
            raise ValueError("Saturated single block")
        mid=(lo+hi)//2
        left,lp=ranged_swaps(pool,lo,mid)
        right,rp=ranged_swaps(pool,mid+1,hi)
        return left+right,lp+rp
    digest=hashlib.sha256(json.dumps(rows,sort_keys=True,separators=(",",":")).encode()).hexdigest()
    return rows,[dict(url=url,sha256=digest,count=len(rows))]


def run():
    claim_usage(STORE,"crypto","2025-01-01T00:00:00Z","2026-01-01T00:00:00Z","development","evaluation-same-transaction-flow")
    events_path=OUT/"onchain-train-events.json.gz"
    screen=OUT/"onchain-train-screen.json.gz"
    high={t for t in read_json(screen)["large_hours"] if t>=YEAR_START}
    by_hour={t:[] for t in sorted(high)}
    for r in read_json(events_path)["events"]:
        t=r["timestamp"]//3600*3600
        if t in high and r["collateral"]==WETH and r["receive_a_token"] is False:
            by_hour[t].append(r)
    bindings=registered(min(r["block"] for rows in by_hour.values() for r in rows))

    def observe(hour):
        events=by_hour[hour]
        debt=defaultdict(int)
        hashes={}
        for e in events:
            debt[e["tx"]]+=int(e["collateral_units"])
            hashes[e["tx"]]=e["block_hash"]
        sold=defaultdict(int)
        swaps,pages=[],[]
        if events:
            lo,hi=min(r["block"] for r in events),max(r["block"] for r in events)
            for pool in POOLS.values():
                batch,segments=ranged_swaps(pool,lo,hi)
                pages.extend(segments)
                for row in batch:
                    tx=row["transactionHash"].lower()
                    if tx not in debt:
                        continue
                    if not row["blockHash"] or not row["data"]:
                        source=transaction(tx)
                        row=next(x for x in source["logs"] if int(x["logIndex"],16)==int(row["logIndex"],16))
                    if row["blockHash"].lower()!=hashes[tx] or row["address"].lower()!=pool or row["topics"][0].lower()!=SWAP:
                        continue
                    payload=row["data"][2:]
                    if len(payload)!=5*64:
                        raise ValueError("Invalid V3 Swap event payload")
                    usdc,eth=signed(payload[:64]),signed(payload[64:128])
                    if eth>0 and usdc<0:
                        sold[tx]+=eth
                        swaps.append(dict(tx=tx,index=int(row["logIndex"],16),pool=pool,usdc_delta=str(usdc),weth_delta=str(eth)))
        seized=sum(debt.values())
        upper=sum(min(value,debt[tx]) for tx,value in sold.items())
        return dict(hour=hour,liquidation_txs=len(debt),seized_weth_wei=str(seized),matched_txs=len(sold),
                    upper_sale_wei=str(upper),eligible=bool(seized and 2*upper>=seized),swaps=swaps,pages=pages)

    with ThreadPoolExecutor(4) as workers:
        hours=list(workers.map(observe,by_hour))
    points=[r["hour"]+7200 for r in hours if r["eligible"]]
    calendar=read_json(OUT/"adaptive-benchmark-static-base.json.gz")["calendars"]["discovery"][1]["rotating"]
    purchase=[dict(start=t,eligible_hours=sum(t<=at<t+30*DAY for at in points),
                   broad_hours=sum(t<=hour+7200<t+30*DAY for hour in high)) for t in calendar]
    result=dict(sources={p.name:checksum(p) for p in (events_path,screen,Path(__file__),OUT/"DEX_FLOW.md")},
                binding=bindings,hours=hours,purchases=purchase,qualified_hours=len(points),
                discovery_admissible=len(points)>=30)
    atomic_json(OUT/"dex-flow-coverage.json",result)
    print(len(points),"of",len(hours),"hours eligible,",sum(r["matched_txs"] for r in hours),"transactions with net-direction swaps")


if __name__=="__main__":
    run()
