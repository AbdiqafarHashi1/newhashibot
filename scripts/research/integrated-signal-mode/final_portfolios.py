"""Final customer books. Admission is fixed; this command has no strategy parameters."""
import csv
from collections import defaultdict
from datetime import date, timedelta, datetime
import gzip
import json
from final_recovery import OUT, PHASES, recover, stats, save, digest
from spot_delay import SOURCE, TAPE, spot_arrivals

def spot_rows():
    with SOURCE.open() as f:
        src=[r for r in csv.DictReader(f) if r['symbol']=='ETHUSDT']
    tape=json.loads(gzip.decompress(TAPE.read_bytes()))
    plans={}
    for lag,cost in [(0,26),(5,26),(15,26),(0,39),(5,39),(15,39)]:
        for r in spot_arrivals(src,tape,lag,cost):
            start=int(datetime.fromisoformat(r['opened']).timestamp()*1000)
            end=int(datetime.fromisoformat(r['closed']).timestamp()*1000)
            e=plans.setdefault(start,dict(id='ETH-SPOT/'+r['opened'],family='crypto.daily-ema-trend',symbol='ETHUSDT',
                at=start,day=r['opened'][:10],arms={}))
            f=dict(state=r['status'])
            if 'r' in r:f.update(r=r['r'],end=end)
            e['arms'][f"{lag}m/{'ordinary' if cost==26 else 'adverse'}"]=f
    return list(plans.values())

def calendar(start,end):
    d=date.fromisoformat(start);stop=date.fromisoformat(end)
    return [(d+timedelta(days=i)).isoformat() for i in range((stop-d).days)]

def main():
    history={k:recover(k) for k in PHASES}
    by=defaultdict(list);days=defaultdict(list)
    for groups,dates in history.values():
        for k,v in groups.items():by[k]+=v;days[k]+=dates[k]
    books={k:stats(v,days[k]) for k,v in by.items()}
    eth=spot_rows()
    books['crypto.daily-ema-trend/ETHUSDT']=stats(eth,calendar('2018-01-01','2026-10-01'))
    # Disjoint instruments. The two futures have already passed shared per-symbol admission.
    # Spot is a separate long/cash scanner. Include all admissions in the common calendar,
    # count only realised exits available by its boundary, and retain crossing positions.
    common=calendar('2026-01-01','2026-10-01'); stop=int(datetime.fromisoformat('2026-10-01T00:00:00+03:00').timestamp()*1000)
    start=int(datetime.fromisoformat('2026-01-01T00:00:00+03:00').timestamp()*1000)
    events=[]
    for p in history['validate'][0]['private_compare/hourly']+eth:
        if not start<=p['at']<stop:continue
        events.append({**p,'arms':{k:({'state':'common_cutoff'} if f.get('end',0)>=stop else f) for k,f in p['arms'].items()}})
    books['customer/crypto_common']=stats(events,common)
    gold=by['FX-GOLD-H1-MOMENTUM/XAUUSD']
    books['customer/forex_gold']=stats(gold,days['FX-GOLD-H1-MOMENTUM/XAUUSD'])
    with (OUT/'final-customer-fills.json.gz').open('wb') as f:
        with gzip.GzipFile(fileobj=f,mode='wb',mtime=0,filename='') as z:
            z.write(json.dumps({'crypto_common':events,'forex_gold':gold},separators=(',',':'),allow_nan=False).encode())
    save('final-portfolios',dict(books=books,source_spot=digest(SOURCE),source_spot_arrivals=digest(TAPE),
        customer_ledger_sha256=digest(OUT/'final-customer-fills.json.gz'),crypto_common_dates=[common[0],common[-1]],
        rules='One active futures reference per symbol and no conflicting directions. Independent ETH spot. Gold uses integrated scanner admissions.'))
if __name__=='__main__':main()
