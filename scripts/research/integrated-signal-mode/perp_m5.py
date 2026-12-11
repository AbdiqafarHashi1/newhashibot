"""Restore only the nine development M5 archives needed for subscriber arrivals."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile
from io import BytesIO
import csv, hashlib, io, json

ROOT=Path(__file__).resolve().parents[3]
CACHE=ROOT/'.tmp/signal-perp-arrivals'
def acquire(pair):
    symbol,month=pair
    name=f'{symbol}-5m-2025-{month:02}.zip'
    url=f'https://data.binance.vision/data/futures/um/monthly/klines/{symbol}/5m/{name}'
    with urlopen(url+'.CHECKSUM',timeout=30) as r: expected,filename=r.read().decode().split()
    with urlopen(url,timeout=30) as r: raw=r.read()
    if hashlib.sha256(raw).hexdigest()!=expected or filename.lstrip('*')!=name: raise ValueError(name)
    with ZipFile(BytesIO(raw)) as archive, archive.open(name[:-3]+'csv') as f:
        rows=[[int(r[0]),*map(float,r[1:5])] for r in csv.reader(io.TextIOWrapper(f)) if r[0].isdigit()]
    if any(b[0]!=a[0]+300000 for a,b in zip(rows,rows[1:])): raise ValueError(name)
    local=CACHE/(name[:-3]+'json')
    buf=json.dumps(rows,separators=(',',':')).encode()
    local.write_bytes(buf)
    return dict(symbol=symbol,name=local.name,url=url,archive_sha256=expected,rows_sha256=hashlib.sha256(buf).hexdigest(),rows=len(rows))
if __name__=='__main__':
    CACHE.mkdir(exist_ok=True,parents=True)
    with ThreadPoolExecutor(3) as pool: result=list(pool.map(acquire,[(s,m) for s in ('BTCUSDT','ETHUSDT','SOLUSDT') for m in (5,6,7)]))
    (ROOT/'docs/research/integrated-signal-mode/perp-arrival-sources.json').write_text(json.dumps(result,indent=2)+'\n')
