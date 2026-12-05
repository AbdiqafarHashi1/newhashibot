"""Validate 40 official ZIP/CHECKSUM pairs. Accept a pre-staged directory."""
import argparse
import csv
import gzip
import hashlib
import io
import json
import re
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

SYMBOLS = 'BTC ETH SOL BNB XRP ADA DOGE LINK AVAX LTC'.split()
BASE = 'https://data.binance.vision/data/futures/um/monthly/'
def stamp(month):
    return int(datetime.fromisoformat(month+'-01').replace(tzinfo=timezone.utc).timestamp()*1000)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('directory',type=Path)
    parser.add_argument('--fetch',action='store_true')
    args=parser.parse_args()
    dest=args.directory
    dest.mkdir(parents=True,exist_ok=True)
    manifest=[]
    for coin in SYMBOLS:
        s=coin+'USDT'
        for month,tf,following in [('2024-08','4h','2024-09'),('2024-09','4h','2024-10'),('2024-10','5m','2024-11'),('2024-10','fundingRate','2024-11')]:
            funding=tf=='fundingRate'
            name=f'{s}-{tf}-{month}.zip'
            url=BASE+(f'fundingRate/{s}/' if funding else f'klines/{s}/{tf}/')+name
            for suffix in ('.CHECKSUM',''):
                path=dest/(name+suffix)
                if not path.exists() and args.fetch:
                    path.write_bytes(urllib.request.urlopen(url+suffix,timeout=30).read())
            sha=hashlib.sha256((dest/name).read_bytes()).hexdigest()
            checksum=(dest/(name+'.CHECKSUM')).read_text().split()
            assert checksum[0]==sha and checksum[1].lstrip('*')==name
            with zipfile.ZipFile(dest/name) as z:
                assert len(z.namelist())==1
                rows=list(csv.reader(io.StringIO(z.read(z.namelist()[0]).decode('utf-8-sig'))))
            header=rows.pop(0) if not re.fullmatch(r'[0-9]+',rows[0][0]) else []
            if funding:
                assert 'calc_time' in header and 'last_funding_rate' in header
                keys=dict(zip(header,range(len(header))))
                normalized=[]
                for r in rows:
                    f={'fundingTime':int(r[keys['calc_time']]),'fundingRate':float(r[keys['last_funding_rate']])}
                    if 'mark_price' in keys:
                        f['markPrice']=float(r[keys['mark_price']]);assert f['markPrice']>0
                    normalized.append(f)
                times=[f['fundingTime'] for f in normalized]
                assert times==sorted(set(times)) and stamp(month)<=times[0]<=times[-1]<stamp(following)
            else:
                w=14400000 if tf=='4h' else 300000
                assert [int(r[0]) for r in rows]==list(range(stamp(month),stamp(following),w))
                assert all(len(r)==12 and int(r[6])==int(r[0])+w-1 for r in rows)
                normalized=[[int(r[0]),*r[1:]] for r in rows]
            (dest/(name+'.json.gz')).write_bytes(gzip.compress(json.dumps(normalized,separators=(',',':')).encode(),mtime=0))
            manifest.append(dict(file=name,url=url,sha256=sha,rows=len(rows),header=header,first=int(rows[0][0]),last=int(rows[-1][0])))
    (dest/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')

if __name__=='__main__':
    main()
