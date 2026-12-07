"""Frozen hourly reversal screen; see protocol under docs/research."""
import gzip
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

ASSETS=("BTCUSDT","ETHUSDT","SOLUSDT")
STEP=900000
START,END=1746057600000,1754006400000
PATH=Path("docs/research/mission1-qualification-b-20261202/data")
COST={"base":12,"stress":22}

def fade(inputs):
    s=max(ASSETS,key=lambda x:abs(inputs[x]))
    n=inputs[s]
    return (s,-1 if n>0 else 1) if abs(n)>=66 else None

def date(t):
    return datetime.fromtimestamp(t/1000,timezone.utc).date().isoformat()

def metrics(rows,cost,sign,delay):
    vals=[sign*r["gross_bps"][str(delay)]-cost for r in rows]
    positives=sum(max(0,x) for x in vals)
    negatives=-sum(min(0,x) for x in vals)
    return dict(n=len(vals),net_bps=sum(vals),mean_bps=sum(vals)/len(vals) if vals else None,
        win_rate=sum(x>0 for x in vals)/len(vals) if vals else None,pf=positives/negatives if negatives else None)

def run():
    data={}; hashes={}
    for symbol in ASSETS:
        path=PATH/f"klines-{symbol}-15m-{START}-{END}.json.gz"
        compressed=path.read_bytes()
        raw=gzip.decompress(compressed)
        hashes[symbol]=hashlib.sha256(raw).hexdigest()
        data[symbol]={}
        for bar in json.loads(raw):
            t=int(bar[0]); o=float(bar[1]); c=float(bar[4])
            if not START<=t<END or t%STEP or int(bar[6])!=t+STEP-1 or t in data[symbol] or not (o>0 and c>0):
                raise ValueError("duplicate, non-native or invalid market data")
            data[symbol][t]=(o,c)
    matched=[]; receipt=[]
    for t in range(START+4*STEP,END-4*STEP,4*STEP):
        if (t//(4*STEP))%8 in (0,7):continue
        if not all(all(t+k*STEP in data[s] for k in (-4,-3,-2,-1,0,1,4)) for s in ASSETS):continue
        matched.append(t)
        inputs={s:(data[s][t-STEP][1]/data[s][t-4*STEP][0]-1)*10000 for s in ASSETS}
        pick=fade(inputs)
        if pick is None:continue
        s, side=pick
        exit=data[s][t+4*STEP][0]
        grosses={str(delay):side*(exit/data[s][t+delay*60000][0]-1)*10000 for delay in (0,15)}
        receipt.append(dict(signal_at=t,day=date(t),symbol=s,side=side,shock_bps=inputs[s],gross_bps=grosses))
    summary={}
    for month in ("2025-05","2025-06","2025-07"):
        rows=[r for r in receipt if r["day"].startswith(month)]
        days=31 if month!="2025-06" else 30
        summary[month]=dict(matched=sum(date(t).startswith(month) for t in matched),
            calendar_days=days,candidate_days=len(set(r["day"] for r in rows)),candidates=len(rows),
            fixed_arms={arm:{str(d):{case:metrics(rows,cost,side,d) for case,cost in COST.items()} for d in (0,15)}
             for arm,side in (("fade",1),("momentum",-1))})
    return dict(summary=summary,input_hashes=hashes,candidates=receipt)

if __name__=="__main__":
    assert fade(dict(BTCUSDT=-20,ETHUSDT=-66,SOLUSDT=65))==("ETHUSDT",1)
    assert fade(dict(BTCUSDT=67,ETHUSDT=-66,SOLUSDT=64))==("BTCUSDT",-1)
    assert fade(dict(BTCUSDT=65,ETHUSDT=-30,SOLUSDT=20)) is None
    print(json.dumps(run(),indent=2,allow_nan=False))
