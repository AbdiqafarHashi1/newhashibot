"""Replay subscriber arrival on every recorded BTC/ETH daily spot trade, using vendor-checked Spot M5 opens."""
import argparse
import csv
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import gzip
import hashlib
from io import BytesIO, TextIOWrapper
import json
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

HERE = Path('docs/research/integrated-signal-mode')
SOURCE = HERE.parent/'daily-specialists/watchlist-trades.csv'
TAPE = HERE/'spot-arrival-bars.json.gz'
STAGES = ['DEVELOPMENT', 'VALIDATION', 'RECENT_EXTENSION']
STEP = 300_000

def digest(b):
    return hashlib.sha256(b).hexdigest()

def archive(key):
    symbol, day = key.split('/')
    name = f'{symbol}-5m-{day}.zip'
    url = f'https://data.binance.vision/data/spot/daily/klines/{symbol}/5m/{name}'
    with urlopen(url+'.CHECKSUM', timeout=35) as stream:
        expected, filename = stream.read().decode().strip().split()
    with urlopen(url, timeout=35) as stream:
        raw = stream.read()
    if filename.lstrip('*') != name or digest(raw) != expected:
        raise ValueError('Vendor checksum mismatch: '+key)
    first = int(datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp()*1000)
    with ZipFile(BytesIO(raw)) as zipfile, zipfile.open(name[:-3]+'csv') as member:
        rows = []
        for row in csv.reader(TextIOWrapper(member)):
            if row[0]=='open_time': continue
            stamp = int(row[0]); scale = 1000 if stamp >= 10**14 else 1
            if stamp//scale != first+len(rows)*STEP or (int(row[6])+1)//scale!=first+(len(rows)+1)*STEP:
                raise ValueError('Unexpected Spot clock: '+key)
            o,h,l,c = map(float,row[1:5])
            if not (0<l<=min(o,c)<=max(o,c)<=h): raise ValueError('Invalid Spot bar')
            rows.append([o,h,l,c])
            if len(rows)==4: break
        if len(rows)!=4: raise ValueError('Incomplete arrival window: '+key)
    return key,dict(url=url,sha256=expected,bars=rows)

def metrics(rows):
    values=[r['r'] for r in sorted(rows,key=lambda r:(r['closed'],r['symbol'])) if 'r' in r]
    gain=sum(max(x,0) for x in values); loss=-sum(min(x,0) for x in values)
    equity=peak=dd=0.; monthly={}
    for x in values:
        equity+=x; peak=max(peak,equity); dd=max(dd,peak-equity)
    for r in rows:
        if 'r' in r:
            m=r['closed'][:7]; monthly[m]=monthly.get(m,0.)+r['r']
    return dict(closes=len(values),wins=sum(x>0 for x in values),pf=gain/loss if loss else None,
                net_r=sum(values),expectancy_r=sum(values)/len(values) if values else None,
                drawdown_r=dd,monthly_r=monthly,excluded=len(rows)-len(values))

def spot_arrivals(rows,tape,delay,bps):
    out=[]
    for r in rows:
        s=r['symbol']; bars=tape[s+'/'+r['entryTimeUTC'][:10]]['bars']; i=delay//5
        ref=float(r['entry']); stop=float(r['initialStop']); unit=ref-stop
        entry=bars[i][0]; exit_price=float(r['exit']); reason=r['reason']
        record=dict(symbol=s,stage=r['stage'],opened=r['entryTimeUTC'],closed=r['exitKnownAtUTC'],reason=reason)
        if abs(bars[0][0]-ref)>0.000001: raise ValueError('Spot reference open mismatch: '+str(record))
        if reason=='DECLARED_STAGE_END_LIQUIDATION': record['status']='OPEN_AT_STAGE_END'
        elif any(b[2]<=stop for b in bars[:i]) or entry<=stop: record['status']='STOP_BEFORE_ENTRY'
        elif abs(entry-ref)>.35*unit: record['status']='OUTSIDE_ZONE'
        else:
            if reason=='TREND_EXIT_NEXT_OPEN':
                end=tape[s+'/'+r['exitKnownAtUTC'][:10]]['bars']
                if abs(end[0][0]-exit_price)>.000001: raise ValueError('Regime exit mismatch')
                # Standing protection remains active until the delayed manual regime exit.
                # The retained ledger has no final trail on a regime exit. Unknown adverse paths
                # are bounded separately by conservatively using the lowest observed bid proxy.
                exit_price=min([end[i][0],*[b[2] for b in end[:i]]])
            record.update(status='CLOSED',entry=entry,exit=exit_price,r=(exit_price-entry-entry*bps/10000)/unit)
        out.append(record)
    return out

def main(restore):
    rows=[r for r in csv.DictReader(SOURCE.open()) if r['symbol'] in ('BTCUSDT','ETHUSDT')]
    keys={r['symbol']+'/'+r['entryTimeUTC'][:10] for r in rows}
    keys.update(r['symbol']+'/'+r['exitKnownAtUTC'][:10] for r in rows if r['reason']=='TREND_EXIT_NEXT_OPEN')
    assert all('2018-01-01'<=k.split('/')[1]<'2026-10-01' for k in keys)
    if restore:
        with ThreadPoolExecutor(max_workers=4) as pool:
            data=dict(pool.map(archive,sorted(keys)))
        TAPE.write_bytes(gzip.compress(json.dumps(data,sort_keys=True,separators=(',',':')).encode(),mtime=0))
    tape=json.load(gzip.open(TAPE))
    assert set(tape)==keys
    results={}; latest={}
    for delay,bps in [(0,26),(5,26),(15,26),(5,39),(15,39)]:
        out=spot_arrivals(rows,tape,delay,bps)
        groups={key:metrics([r for r in out if (symbol=='ALL' or r['symbol']==symbol) and (stage=='ALL' or r['stage']==stage)])
                for symbol in ['ALL','BTCUSDT','ETHUSDT'] for stage in ['ALL',*STAGES] for key in [symbol+'/'+stage]}
        results[f'{delay}m/{bps}bps']=groups
        if delay==5 and bps==26: latest=groups
    eligible=[s for s in ('BTCUSDT','ETHUSDT') if latest[s+'/ALL']['pf']>=1.20 and
              all(latest[s+'/'+p]['net_r']>0 for p in STAGES) and latest[s+'/RECENT_EXTENSION']['closes']>=10]
    report=dict(source_sha256=digest(SOURCE.read_bytes()),arrival_tape_sha256=digest(TAPE.read_bytes()),
                archive_days=len(keys),eligible=eligible,scenarios=results)
    (HERE/'spot-delay.json').write_text(json.dumps(report,indent=2,sort_keys=True)+'\n')
    print(eligible, {s: [round(latest[s+'/'+p]['pf'],3) for p in STAGES] for s in ['BTCUSDT','ETHUSDT']})
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--restore',action='store_true');main(p.parse_args().restore)
