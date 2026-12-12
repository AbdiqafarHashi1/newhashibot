"""Checksum-verified cache-first inputs for the frozen crypto performance search."""
from pathlib import Path
import sys, json, hashlib, argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'scripts/research/mission1'))
import crypto_prop_2step_data as source

SYMBOLS=('BTCUSDT','ETHUSDT','SOLUSDT','XRPUSDT','BNBUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','SUIUSDT','ADAUSDT')
MONTHS=tuple(f'{year}-{month:02}' for year,lo,hi in ((2024,10,12),(2025,1,12),(2026,1,10)) for month in range(lo,hi+1))

def main():
 parser=argparse.ArgumentParser();parser.add_argument('--minutes',action='store_true');parser.add_argument('--workers',type=int,default=12);args=parser.parse_args()
 store=ROOT/'.tmp/crypto-performance-20261212';store.mkdir(parents=True,exist_ok=True)
 jobs=[]
 for kind in source.KINDS:
  for symbol in SYMBOLS:
   for month in MONTHS:
    original,url=source.archive(kind,symbol,month)
    jobs.append((original,url,kind,symbol,month))
 if args.minutes:
  for symbol in SYMBOLS:
   for month in MONTHS:
    if month<'2025-01':continue
    name=f'{symbol}-1m-{month}.zip';path=store/'minutes'/name
    jobs.append((path,f'{source.URL}/klines/{symbol}/1m/{name}','1m',symbol,month))
 rows=[];failures=[]
 def job(item):
  path,url,kind,symbol,month=item;path.parent.mkdir(parents=True,exist_ok=True)
  restored=path.exists() and path.with_suffix('.sha256').exists()
  source.retrieve_path(path,url)
  return dict(path=str(path.relative_to(ROOT)),source=url,kind=kind,symbol=symbol,month=month,sha256=hashlib.sha256(path.read_bytes()).hexdigest(),bytes=path.stat().st_size,cache_hit=restored)
 with ThreadPoolExecutor(max_workers=args.workers) as pool:
  futures={pool.submit(job,item):item for item in jobs}
  for i,f in enumerate(as_completed(futures),1):
   try:rows.append(f.result())
   except Exception as error:failures.append({'source':futures[f][1],'error':str(error)})
   if i%25==0 or i==len(jobs):print(f'{i}/{len(jobs)} archives, {len(failures)} failures',flush=True)
   (store/'acquisition.json').write_text(json.dumps({'schema':'crypto-performance-acquisition/v1','reason':'Original hourly raw files absent from prior result-only Actions artifacts; new minute flow inputs required by frozen protocol.','rows':rows,'failures':failures},indent=2))
 if failures:raise SystemExit(f'{len(failures)} missing inputs; do not silently substitute another universe')
 print('ACQUISITION_COMPLETE',len(rows),sum(r['bytes'] for r in rows),flush=True)

if __name__=='__main__':main()
