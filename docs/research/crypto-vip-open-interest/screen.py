"""Run with Python 3 and a directory of official ZIPs plus .CHECKSUM files."""
import argparse
import csv
import hashlib
import io
import json
import math
import sys
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import mean

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'vip-prior-day-rs'))
from replay import read, BAR, DAY, SYMBOLS, START, END

FIVE = BAR // 3
FIRST = int(datetime(2025,5,6,tzinfo=timezone.utc).timestamp()*1000)


def load_day(directory, symbol, day):
    date = datetime.fromtimestamp(day/1000,timezone.utc).date().isoformat()
    name = f'{symbol}-metrics-{date}.zip'
    data = (directory/name).read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    checksum = (directory/(name+'.CHECKSUM')).read_text().split()
    if len(checksum)!=2 or checksum[0].lower()!=digest or checksum[1].lstrip('*')!=name:
        raise ValueError('invalid checksum '+name)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        assert archive.namelist()==[name[:-4]+'.csv']
        rows = csv.DictReader(io.StringIO(archive.read(archive.namelist()[0]).decode('utf-8-sig')))
        assert {'create_time','symbol','sum_open_interest','sum_open_interest_value'} <= set(rows.fieldnames)
        points = {}
        for row in rows:
            stamp = datetime.fromisoformat(row['create_time'])
            stamp = int((stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)).timestamp()*1000)
            quantity = float(row['sum_open_interest'])
            assert row['symbol']==symbol and stamp not in points and math.isfinite(quantity) and quantity>0
            points[stamp] = quantity
    assert sorted(points)==list(range(day,day+DAY,FIVE))
    return points,dict(file=name,sha256=digest,rows=len(points))


def label(points,t):
    early,late=t-4*FIVE,t-FIVE
    if early not in points or late not in points:
        return None
    change=(points[late]-points[early])/points[early]
    return 'shrink' if change<=-.001 else 'accumulation' if change>=.001 else 'neutral'


def match(events):
    pools=defaultdict(list)
    for key,kind,t in events:
        if kind!='shrink':
            pools[key,kind].append(t)
        elif pools[key,'neutral'] and pools[key,'accumulation']:
            yield key[0],t,pools[key,'neutral'].pop(),pools[key,'accumulation'].pop()


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('directory',type=Path)
    parser.add_argument('--compatibility-only',action='store_true')
    args=parser.parse_args()
    points={s:{} for s in SYMBOLS}
    manifest=[]
    for d in range(1 if args.compatibility_only else 7):
        for s in SYMBOLS:
            data,receipt=load_day(args.directory,s,FIRST+d*DAY)
            points[s].update(data);manifest.append(receipt)
    if args.compatibility_only:
        print(json.dumps(manifest,indent=2));return
    prices={};funding={}
    for s in SYMBOLS:
        rows=read('klines',s,'15m')
        assert [x[0] for x in rows]==list(range(START,END,BAR))
        prices[s]={x[0]:(float(x[1]),float(x[4])) for x in rows}
        funding[s]=[int(x['fundingTime']) for x in read('funding',s,'rates')]
    events=[];free=Counter();counts=Counter();dates=set()
    for t in range(FIRST,FIRST+7*DAY,BAR):
        btc=prices['BTCUSDT']
        if btc[t-BAR][1]<=btc[t-DAY-BAR][1]: continue
        for s in SYMBOLS:
            o,c=prices[s][t-BAR];loss=(o-c)/o*10000
            if loss<25: continue
            kind=label(points[s],t)
            if kind is None:
                counts['missing_lag']+=1;continue
            counts['eligible_'+kind]+=1
            if t<free[s]: continue
            free[s]=t+5*BAR
            events.append(((s,(t%DAY)//(8*3600000),int(loss>=50)+int(loss>=100)),kind,t))
            counts['nonoverlap_'+kind]+=1;dates.add(t//DAY)
    triplets=list(match(events));counts['matched']=len(triplets)
    accepted=[row for row in triplets if not any(t<=f<=t+5*BAR for t in row[1:] for f in funding[row[0]])]
    results=[]
    for delay in (0,1):
        for cost in (8,15):
            groups=[[] for _ in range(3)]
            for s,*times in accepted:
                for group,t in zip(groups,times):
                    entry=prices[s][t+delay*BAR][0];exit_price=prices[s][t+(delay+4)*BAR][0]
                    group.append(10000*(exit_price-entry)/entry-cost*(1+exit_price/entry))
            values=[mean(g) if g else None for g in groups]
            wins=[sum(v>0 for v in g) for g in groups]
            results.append(dict(delay_minutes=15*delay,cost_bps_side=cost,mean_bps_shrink_neutral_accumulation=values,wins_shrink_neutral_accumulation=wins,
                                excess_bps=[values[0]-v for v in values[1:]] if accepted else [None,None]))
    print(json.dumps(dict(manifest=manifest,counts=counts,eligible_days=7,nonoverlap_event_days=len(dates),funding_safe_triplets=accepted,results=results),indent=2))


if __name__=='__main__':
    main()
