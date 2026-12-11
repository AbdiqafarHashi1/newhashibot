"""Download only the nominated watchlist and historical verification periods.
No strategy search; no reserved November/December 2026 observations.
"""
import argparse,json,sys,math
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime,timezone
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'mission1'))
import crypto_prop_2step_data as data
SYMBOLS=('BTCUSDT','ETHUSDT','SOLUSDT','XRPUSDT','BNBUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','SUIUSDT','ADAUSDT','1000PEPEUSDT','APTUSDT','1000SHIBUSDT','SEIUSDT','NEARUSDT','UNIUSDT','BCHUSDT','AAVEUSDT','INJUSDT','LTCUSDT')
Q=900000
F=14400000
def epoch(d):return data.epoch(d)*1000
def fetch(kind,symbol,month,tf):
    name=f'{symbol}-{tf if kind!="fundingRate" else "fundingRate"}-{month}.zip'
    folder=data.OUT/'final-native'/kind
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/name
    url=f'{data.URL}/{kind}/{symbol}/'+('' if kind=='fundingRate' else tf+'/')+name
    data.retrieve_path(path,url)
    rows,digest=data.checked_csv(path,url)
    return rows,digest
def prepare(symbol,months,warm,start,end,out):
    hashes={}
    bars=[]
    for m in (*warm,*months):
        tf='4h' if m in warm else '15m'
        rows,hashes[f'{symbol}-{tf}-{m}']=fetch('klines',symbol,m,tf)
        parsed=[[int(x[0]),*map(float,x[1:6]),int(x[6]),float(x[7])] for x in rows]
        width=F if tf=='4h' else Q
        a,b=epoch(m+'-01'),data.monthly_end(m)*1000
        assert [x[0] for x in parsed]==list(range(a,b,width)),f'{symbol} {m} missing or duplicate {tf} bars'
        assert all(x[6]==x[0]+width-1 and 0<x[3]<=min(x[1],x[4])<=max(x[1],x[4])<=x[2] and x[5]>=0 and all(math.isfinite(n) for n in x[1:]) for x in parsed)
        bars.extend(parsed)
    warmbars=[x for x in bars if x[0]<start]
    q=[x for x in bars if x[0]>=start]
    assert len(q)==(end-start)//Q
    funding=[]
    for m in months:
        rows,hashes[f'{symbol}-funding-{m}']=fetch('fundingRate',symbol,m,'fundingRate')
        marks,hashes[f'{symbol}-mark-{m}']=fetch('markPriceKlines',symbol,m,'1h')
        opening={int(x[0]):float(x[1]) for x in marks}
        for x in rows:
            raw=int(x[0]);at=round(raw/3600000)*3600000
            assert abs(raw-at)<=60000 and start<=at<end, f'{symbol} {m} invalid funding timestamp {raw}'
            if at not in opening:
                # Use the same checksum-verified daily archive recovery as the
                # existing hourly loader, never interpolate a settlement mark.
                day=datetime.fromtimestamp(at/1000,timezone.utc).date().isoformat()
                name=f'{symbol}-1h-{day}.zip'
                path=data.OUT/'final-native'/'markPriceKlines'/name
                url=f'{data.URL.replace("/monthly","/daily")}/markPriceKlines/{symbol}/1h/{name}'
                data.retrieve_path(path,url)
                daily,digest=data.checked_csv(path,url)
                hashes[f'{symbol}-mark-supplement-{day}']=digest
                matches=[b for b in daily if int(b[0])==at]
                assert len(matches)==1, f'{symbol} {day} missing verified funding mark {at}'
                opening[at]=float(matches[0][1])
            assert math.isfinite(opening[at]) and opening[at]>0, f'{symbol} {m} invalid funding mark {at}'
            rate=float(x[2]);assert math.isfinite(rate)
            funding.append(dict(fundingTime=at,fundingRate=rate,markPrice=opening[at],symbol=symbol,interval=float(x[1])))
    assert funding and funding[0]['fundingTime']==start and end-funding[-1]['fundingTime']<=8*3600000
    assert all(a['fundingTime']<b['fundingTime'] and (b['fundingTime']-a['fundingTime'])/3600000 in (a['interval'],b['interval']) for a,b in zip(funding,funding[1:])),f'{symbol} funding gap'
    (out/f'{symbol}.json').write_text(json.dumps(dict(warm=warmbars,rows=q,funding=funding,hashes=hashes),separators=(',',':')))
    print('VERIFIED',symbol,len(warmbars),len(q),len(funding),flush=True)
def main():
    p=argparse.ArgumentParser();p.add_argument('--period',choices=('2025','2026'),required=True);p.add_argument('--out',required=True);a=p.parse_args()
    y=int(a.period);months=tuple(f'{y}-{m:02d}' for m in range(1,13 if y==2025 else 11))
    # Six months of prior 4h candles, up to the actual scanner history cap.
    warm=tuple(f'{y-1}-{m:02d}' for m in range(7,13))
    start=epoch(months[0]+'-01');end=data.monthly_end(months[-1])*1000
    out=Path(a.out);out.mkdir(parents=True,exist_ok=True)
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda s:prepare(s,months,warm,start,end,out),SYMBOLS))
    (out/'scope.json').write_text(json.dumps(dict(start=start,end=end,symbols=SYMBOLS)))
if __name__=='__main__':main()
