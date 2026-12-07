"""Causal round-number failed-breakout screen; see frozen protocol."""
import gzip
import hashlib
import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT=Path('docs/research/mission1-forex-20261203/data')
PIPS={'GBPUSD':.0001,'USDJPY':.01}
LONDON=ZoneInfo('Europe/London')
COST={'base':1.7,'stress':4.0}
DELAYS=(0,5,15)

def signal(rows,pip,shift):
    def mid(slot):
        r=rows[slot]
        return (r['close']+r['ask_close'])/2/pip
    candidates=[]
    for i in range(480, 720, 5):  # open timestamp; close observed 5m later
        prev, now=mid(i-5),mid(i)
        for grid in range(int(min(prev,now)//50)-1,int(max(prev,now)//50)+2):
            level=grid*50+shift
            side=-1 if prev<=level-.5 and now>=level+.5 else 1 if prev>=level+.5 and now<=level-.5 else 0
            if not side:continue
            for j in range(i+5,min(i+15,715)+1,5):
                if side*(mid(j)-level)>=.5:
                    candidates.append((j+5,i,level,side))
                    break
    return min(candidates,default=None)

def edge(side,a,b):
    return 1e4*(b['open']-a['ask_open'] if side==1 else a['open']-b['ask_open'])/((a['open']+a['ask_open'])/2)

def summarize(values):
    n=len(values)
    win=sum(max(0,x) for x in values);loss=-sum(min(0,x) for x in values)
    return dict(n=n,mean_bps=sum(values)/n if n else None,pf=win/loss if loss>0 else None,win_rate=sum(x>0 for x in values)/n if n else None)

def run():
    summary={}; receipts=[]; hashes={}
    for symbol,pip in PIPS.items():
        days={}
        for month in ('02','03'):
            f=ROOT/f'{symbol}-5m-2026-{month}.json.gz'; blob=f.read_bytes(); hashes[f.name]=hashlib.sha256(blob).hexdigest()
            for row in json.loads(gzip.decompress(blob)):
                t=datetime.fromisoformat(row['open_time']).astimezone(LONDON); date=t.date().isoformat()
                if not '2026-02-09'<=date<='2026-03-31' or t.weekday()>=5:continue
                m=t.hour*60+t.minute
                if not 475<=m<=780 or not (0<row['open']<=row['ask_open'] and 0<row['close']<=row['ask_close']):continue
                day=days.setdefault(date,{})
                if m in day:raise ValueError('duplicate timestamp')
                day[m]=row
        complete=[date for date, rows in sorted(days.items()) if all(m in rows for m in range(475,781,5))]
        for date in complete:
            rows=days[date]
            for arm,shift in [('round',0),('shifted',25)]:
                pick=signal(rows,pip,shift)
                if pick is None:continue
                close,cross,level,side=pick
                for delay in DELAYS:
                    gross=edge(side,rows[close+delay],rows[close+60])
                    receipts.append(dict(symbol=symbol,date=date,arm=arm,delay=delay,cross_close=cross+5,confirmation=close,level_pips=level,side=side,gross_bps=gross))
        summary[symbol]={}
        for m in ('2026-02','2026-03'):
            rows=[r for r in receipts if r['symbol']==symbol and r['date'].startswith(m)]
            summary[symbol][m]={'complete_days':sum(d.startswith(m) for d in complete),**{
                arm:{str(delay):{name:summarize([r['gross_bps']-cost for r in rows if r['arm']==arm and r['delay']==delay]) for name,cost in COST.items()} for delay in DELAYS} for arm in ('round','shifted')}}
    return dict(summary=summary,inputs=hashes,receipts=receipts)

if __name__=='__main__':
    assert abs(edge(1,{'open':1,'ask_open':1.0001},{'open':1.0002,'ask_open':1.0003})-.9999500025)<1e-6
    toy={i:{'close':100,'ask_close':100} for i in range(475,781,5)}
    toy[475]={'close':99,'ask_close':99};toy[480]={'close':101,'ask_close':101};toy[485]={'close':99,'ask_close':99}
    assert signal(toy,1,0)==(490,480,100,-1) and signal(toy,1,25) is None
    print(json.dumps(run(),indent=2,allow_nan=False))
