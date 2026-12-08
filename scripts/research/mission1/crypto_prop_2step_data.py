"""Download and validate public USDT-perpetual inputs for the fixed Crypto Prop campaign."""
from concurrent.futures import ThreadPoolExecutor, as_completed
import csv
from datetime import datetime, timezone
from math import isfinite
from hashlib import sha256
from pathlib import Path
from time import sleep
from urllib.request import urlopen
from zipfile import ZipFile


OUT = Path(__file__).resolve().parents[3]/'.tmp/crypto-prop-2step'
URL = 'https://data.binance.vision/data/futures/um/monthly'
SYMBOLS = ('BTCUSDT','ETHUSDT','SOLUSDT','XRPUSDT','BNBUSDT')
MONTHS = tuple(f'{year}-{month:02}' for year,low,high in ((2024,10,12),(2025,1,12),(2026,1,11))
               for month in range(low,high+1))
KINDS = ('klines','markPriceKlines','fundingRate')
HOUR = 3600


def epoch(day):
    return int(datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp())


def archive(kind, symbol, month):
    label='fundingRate' if kind=='fundingRate' else '1h'
    name=f'{symbol}-{label}-{month}.zip'
    relative=f'{kind}/{symbol}/'+('' if kind=='fundingRate' else '1h/')+name
    return OUT/kind/name, URL+'/'+relative


def fetch(url):
    for delay in (0,1,3):
        if delay:
            sleep(delay)
        try:
            with urlopen(url,timeout=40) as result:
                return result.read()
        except OSError:
            if delay==3:
                raise
    raise AssertionError('unreachable')


def retrieve(job):
    return retrieve_path(*archive(*job))


def retrieve_path(path,url):
    checksum=path.with_suffix('.sha256')
    if path.is_file() and checksum.is_file():
        expected=checksum.read_text().strip()
        if sha256(path.read_bytes()).hexdigest()==expected:
            return path
    expected=fetch(url+'.CHECKSUM').decode().split()[0]
    data=fetch(url)
    if sha256(data).hexdigest()!=expected:
        raise ValueError(f'Archive checksum failed: {url}')
    path.write_bytes(data)
    checksum.write_text(expected+'\n')
    return path


def main(symbols=SYMBOLS):
    jobs=[(kind,symbol,month) for kind in KINDS for symbol in symbols for month in MONTHS]
    for kind in KINDS:
        (OUT/kind).mkdir(parents=True,exist_ok=True)
    failures=[]
    with ThreadPoolExecutor(max_workers=16) as pool:
        futures={pool.submit(retrieve,job):job for job in jobs}
        for i,future in enumerate(as_completed(futures),1):
            try:
                future.result()
            except Exception as exc:
                failures.append((futures[future],str(exc)))
                print('Input failure',failures[-1],flush=True)
            if i%30==0 or i==len(jobs):
                print(f'{i}/{len(jobs)} inputs checked',flush=True)
    if failures:
        raise SystemExit(f'{len(failures)} archive failures')


def monthly_end(month):
    year,number=map(int,month.split('-'))
    return epoch(f'{year+int(number==12)}-{number%12+1:02}-01')


def validated_rows(kind,symbol,month):
    return checked_csv(*archive(kind,symbol,month))


def checked_csv(path,url):
    expected=path.with_suffix('.sha256').read_text().strip()
    if sha256(path.read_bytes()).hexdigest()!=expected:
        raise ValueError(f'Cached archive mismatch: {url}')
    with ZipFile(path) as z:
        names=z.namelist()
        if len(names)!=1 or not names[0].endswith('.csv'):
            raise ValueError(f'Unexpected archive contents: {url}')
        lines=z.read(names[0]).decode().splitlines()
    rows=list(csv.reader(lines))
    return rows[1:] if not rows[0][0].isdigit() else rows, expected


def load_campaign(symbols=SYMBOLS, *, variable_funding=False):
    by_kind={k:{s:{} for s in symbols} for k in KINDS}
    receipts=[]
    for kind in KINDS:
        for symbol in symbols:
            for month in MONTHS:
                rows,digest=validated_rows(kind,symbol,month)
                series=by_kind[kind][symbol]
                start,end=epoch(month+'-01'),monthly_end(month)
                rows_count=len(rows)
                if kind=='markPriceKlines':
                    missing=set(range(start,end,HOUR))-{int(row[0])//1000 for row in rows}
                    if missing:
                        recovered=[]
                        for utc_day in sorted({datetime.fromtimestamp(t,timezone.utc).date().isoformat() for t in missing}):
                            name=f'{symbol}-1h-{utc_day}.zip'
                            path=OUT/kind/name
                            url=f'{URL.replace("/monthly","/daily")}/{kind}/{symbol}/1h/{name}'
                            retrieve_path(path,url)
                            daily,day_digest=checked_csv(path,url)
                            used=[row for row in daily if int(row[0])//1000 in missing]
                            recovered.extend(used)
                            receipts.append(dict(kind=kind,symbol=symbol,month=month,
                                                 supplement_date=utc_day,sha256=day_digest,source=url,rows=len(used)))
                        rows=sorted([*rows,*recovered],key=lambda row:int(row[0]))
                timestamps=[]
                for row in rows:
                    raw=int(row[0])
                    if kind=='fundingRate':
                        at=round(raw/(HOUR*1000))*HOUR
                        interval=float(row[1])
                        rate=float(row[2])
                        if abs(raw-at*1000)>60000 or not isfinite(rate) or interval<=0:
                            raise ValueError(f'Invalid funding record: {symbol}, {row}')
                        item=(interval,rate)
                    else:
                        at=raw//1000
                        o,h,l,c,v=map(float,row[1:6])
                        if raw%1000 or int(row[6])!=raw+HOUR*1000-1 or not all(map(isfinite,(o,h,l,c,v))) or not 0<l<=min(o,c)<=max(o,c)<=h or v<0:
                            raise ValueError(f'Invalid {kind} bar: {symbol}, {row}')
                        item=dict(t=at,o=o,h=h,l=l,c=c,v=v)
                    if not start<=at<end or at in series or not at%HOUR==0 or (timestamps and at<=timestamps[-1]):
                        raise ValueError(f'Unexpected archive timestamp: {kind}, {symbol}, {at}')
                    timestamps.append(at)
                    series[at]=item
                if kind!='fundingRate' and timestamps!=list(range(start,end,HOUR)):
                    raise ValueError(f'Incomplete hourly data: {kind}, {symbol}, {month}')
                if kind=='fundingRate' and not timestamps:
                    raise ValueError(f'Empty funding data: {symbol}, {month}')
                receipts.append(dict(kind=kind,symbol=symbol,month=month,sha256=digest,
                                     source=archive(kind,symbol,month)[1],rows=rows_count))
    funding_clock=list(range(epoch(MONTHS[0]+'-01'),monthly_end(MONTHS[-1]),8*HOUR))
    for symbol,calendar in by_kind['fundingRate'].items():
        if variable_funding:
            validate_variable_funding(symbol, calendar)
        elif list(calendar)!=funding_clock or any(interval!=8 for interval,_ in calendar.values()):
            raise ValueError(f'Incomplete or non-8H funding archive: {symbol}')
    return by_kind,receipts


def validate_variable_funding(symbol, calendar):
    events = list(calendar.items())
    start, end = epoch(MONTHS[0]+'-01'), monthly_end(MONTHS[-1])
    if not events or events[0][0] != start or not 0 < end-events[-1][0] <= 8*HOUR:
        raise ValueError(f'Incomplete funding boundary: {symbol}')
    for at, (interval, _) in events:
        if interval not in (1, 2, 4, 8):
            raise ValueError(f'Invalid archived funding interval: {symbol}, {at}, {interval}')
    for (before, (previous, _)), (at, (interval, _)) in zip(events, events[1:]):
        if (at-before)/HOUR not in (previous, interval):
            raise ValueError(f'Unexpected archived funding gap: {symbol}, {before}, {at}')


if __name__=='__main__':
    main()
