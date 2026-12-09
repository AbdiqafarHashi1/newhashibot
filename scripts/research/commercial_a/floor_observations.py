"""Locate the delayed Funded floor observations, then measure synchronized minute marks until a possible exit."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.request import urlopen
import pandas as pd
from accounts import Account, ARMS
from data import checksum, materialize
from diagnostic import summarize
from evaluation import STRESSES, lineup
from reference import FIRST, CUT, EVIDENCE, STORE, HOUR, context, atomic_json, claim_usage, read_json, identity
from transfer import NAME, shock
from signals import archived
from crypto_prop_v2_refined import stressed_signals


def locate(ctx,specs,streams,names):
    tape,raw,offers,trail,profile=ctx
    raw,offers=lineup(raw,offers,streams,names,"replace-C6")
    stress=STRESSES["delayed"]
    raw=stressed_signals(raw,{"delay_entry":1})
    offers=stressed_signals(offers,stress)
    arm=next(a for a in ARMS if a.name=="F6-cushion-100")
    a=Account(tape,offers,trail,FIRST,CUT,"FUNDED",profile=profile,arm=arm,raw=raw,sleeves=specs,stress=stress)
    for at in range(FIRST,CUT,HOUR):
        a.step(at)
        if a.failure:break
    low=dict(a.minimum_funded_observation)
    prior=[p for p in a.audit["positions"] if p["closed"]<=low["observed_at"]]
    recent=sorted(prior,key=lambda p:(p["closed"],p["opened"],p["symbol"]))[-3:]
    low["last_three_closed_positions"]=[dict(p,
        entry_receipt=next(e for e in a.entries if e["at"]==p["opened"] and e["symbol"]==p["symbol"]),
        exit_legs=[leg for leg in a.trades if leg["opened"]==p["opened"] and leg["symbol"]==p["symbol"]])
        for p in recent]
    return low,summarize(a,FIRST,at+HOUR)


def minute(item):
    symbol,day,kind=item
    d=datetime.fromisoformat(day).replace(tzinfo=timezone.utc);b=d+timedelta(days=1)
    claim_usage(STORE,"crypto",d.isoformat(),b.isoformat(),"development","mission-A-targeted-funded-floor")
    url=f"https://data.binance.vision/data/futures/um/daily/{kind}/{symbol}/1m/{symbol}-1m-{day}.zip"
    previous=EVIDENCE/"minimum-cushion-minutes.json"
    pins={r["url"]:r["sha256"] for r in read_json(previous)["sources"]} if previous.exists() else {}
    sha=pins.get(url)
    if sha is None:
        with urlopen(url+".CHECKSUM",timeout=40) as resp:
            sha=resp.read().decode().split()[0]
    pin=dict(venue="Binance",start=d.isoformat(),end_exclusive=b.isoformat(),sha256=sha,urls=[url],path=None,hash_unit="archive")
    df=archived(materialize(pin,STORE,fetch=True))
    rows={int(row[0])//1000:tuple(float(z) for z in row[1:5]) for row in df.itertuples(index=False,name=None)}
    if len(rows)!=1440:raise ValueError("Missing one-minute observations")
    return item,rows,dict(url=url,sha256=sha,instrument=symbol,kind=kind,start=d.isoformat(),end_exclusive=b.isoformat())


def audit(record,bars):
    h=record["hour"];day=datetime.fromtimestamp(h,timezone.utc).date().isoformat()
    positions=record["positions"]
    if not positions:
        return dict(hour=h,adverse_observation=record,internal_floor=22875.,firm_static_floor=22500.,
                    synchronized_mark_samples=0,minimum_fixed_inventory_mark=[record["observed_at"],"booked-flat",record["balance"]],
                    minimum_cushion_until_possible_exit=record["balance"]-22875.,first_possible_bracket=None,
                    scope="recorded booked balance with zero outstanding positions")
    aligned=[]
    barrier=None
    for t in range(h,h+HOUR,60):
        marks=[bars[p["symbol"],day,"markPriceKlines"][t] for p in positions]
        mtm=lambda i:record["balance"]+sum(p["side"]*p["quantity"]*(m[i]-p["entry"]) for p,m in zip(positions,marks))
        aligned.append([t,"open",mtm(0)])
        possible=[]
        for p in positions:
            o,high,low,c=bars[p["symbol"],day,"klines"][t]
            s=p["side"]
            if (low if s>0 else high)*s<=p["stop"]*s:
                possible.append([p["symbol"],"stop"])
            if p["target"] is not None and (high if s>0 else low)*s>=p["target"]*s:
                possible.append([p["symbol"],"target"])
        if possible:
            barrier=dict(minute=t,possible=possible)
            break
        aligned.append([t+60,"close",mtm(3)])
    minimum=min(aligned,key=lambda row:row[2])
    return dict(hour=h,adverse_observation=record,internal_floor=22875.,firm_static_floor=22500.,
                synchronized_mark_samples=len(aligned),minimum_fixed_inventory_mark=minimum,
                minimum_cushion_until_possible_exit=minimum[2]-22875.,first_possible_bracket=barrier,
                scope="conditional fixed inventory from this hour's observed snapshot, stop at first possible bracket minute; executable depth and intraminute equity unresolved")


if __name__=="__main__":
    ctx=context();specs,streams=shock(ctx[0],FIRST,CUT)
    low={n:locate(ctx,specs,streams,names)[0] for n,names in (("C1+C2",()),("F7-default",(NAME,)))}
    jobs=sorted({(p["symbol"],datetime.fromtimestamp(v["hour"],timezone.utc).date().isoformat(),kind)
                 for v in low.values() for p in v["positions"] for kind in ("klines","markPriceKlines")})
    refs=[];bars={}
    with ThreadPoolExecutor(4) as pool:
        for key,rows,ref in pool.map(minute,jobs):
            bars[key]=rows;refs.append(ref)
    out={n:audit(v,bars) for n,v in low.items()}
    atomic_json(EVIDENCE/"minimum-cushion-minutes.json",dict(results=out,sources=refs,identity=identity(),
        market="Binance USD-M minute trade and mark",owner="A",purpose="historical delayed-arm floor diagnostic",
        first_use="targeted local minute acquisition on previously used dates",forward_horizon="one hour"))
    for n,r in out.items():print(n,r["hour"],len(r["adverse_observation"]["positions"]),r["minimum_cushion_until_possible_exit"],r["first_possible_bracket"])

