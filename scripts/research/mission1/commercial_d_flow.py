"""One predeclared genuine aggTrade calibration day. Trade-price markouts, NOT fills."""
import csv,gzip,hashlib,io,json,math,statistics,urllib.request,urllib.error,zipfile
from collections import defaultdict,Counter
from pathlib import Path
OUT=Path(__file__).resolve().parents[3]/'docs/research/mission1-commercial-d-20261203';DATA=OUT/'data'
DAY='2025-06-05';BASE='https://data.binance.vision/data/futures/um/daily/'
def acquire(kind):
 DATA.mkdir(exist_ok=True);name=f'SOLUSDT-{kind}-{DAY}.zip';path=DATA/name;url=BASE+f'{kind}/SOLUSDT/'+name
 try:
  if not path.exists():
   with urllib.request.urlopen(urllib.request.Request(url,method='HEAD'),timeout=20) as r:
    size=int(r.headers.get('Content-Length','0'))
    if not 0<size<=64*1024*1024:raise ValueError('CALIBRATION_SIZE_BUDGET')
   with urllib.request.urlopen(url,timeout=40) as r:raw=r.read(64*1024*1024+1)
   if len(raw)>64*1024*1024:raise ValueError('CALIBRATION_SIZE_BUDGET')
   with urllib.request.urlopen(url+'.CHECKSUM',timeout=20) as r:checksum=r.read().decode()
   if checksum.split()[0]!=hashlib.sha256(raw).hexdigest():raise ValueError('CHECKSUM_MISMATCH')
   path.write_bytes(raw);(DATA/(name+'.CHECKSUM')).write_text(checksum)
  raw=path.read_bytes();expected=(DATA/(name+'.CHECKSUM')).read_text().split()[0]
  assert hashlib.sha256(raw).hexdigest()==expected
  return dict(kind=kind,url=url,path=str(path.relative_to(OUT)),bytes=len(raw),sha256=expected,status='ACQUIRED_CHECKSUM_VERIFIED')
 except urllib.error.HTTPError as e:return dict(kind=kind,url=url,status='UNAVAILABLE',http_status=e.code)

def markouts(seconds,events):
 out=[]
 # Only events separated >=180seconds are retained within each hypothesis/session.
 last={}
 for e in events:
  session=e['at']//28800
  if e['at']-last.get((e['hypothesis'],session),-1e10)<180:continue
  last[e['hypothesis'],session]=e['at'];values={}
  entry=seconds.get(e['at'])
  if not entry:continue
  for horizon in (30,60,180):
   future=seconds.get(e['at']+horizon)
   if future:values[str(horizon)]=e['side']*(future['p']/entry['p']-1)*10000
  if len(values)==3:out.append({**e,'session_utc':['00-08','08-16','16-24'][session%3],'reference_markouts_bps':values})
 return out

def run():
 manifests=[acquire(k) for k in ('aggTrades','bookTicker','bookDepth')];(OUT/'granular-data-index.json').write_text(json.dumps({'predeclared_day':DAY,'inventory':'Repository has retained klines/funding/specs and Gold quote ticks, no retained Crypto granular trades/bid-ask/LOB. This acquisition is one non-holdout calibration day. bookDepth percent-volume aggregates are not executable prices.','sources':manifests},indent=2)+'\n')
 m=manifests[0]
 if m['status']!='ACQUIRED_CHECKSUM_VERIFIED':return
 z=zipfile.ZipFile(OUT/m['path']);name=z.namelist()[0];seconds={};lastid=None;gaps=0;count=0;first=None;last=None
 with z.open(name) as f:
  rows=csv.DictReader(io.TextIOWrapper(f));columns=rows.fieldnames
  for r in rows:
   t=int(r['transact_time']);id=int(r['agg_trade_id']);price=float(r['price']);qty=float(r['quantity']);buy=r['is_buyer_maker'].lower()=='false'
   if lastid is not None:
    if id<=lastid:raise ValueError('DUPLICATE_OR_REVERSED_AGG_ID')
    gaps+=id-lastid-1
   if last is not None and t<last:raise ValueError('REVERSED_TIME')
   if min(price,qty)<=0:raise ValueError('NONPOSITIVE_TRADE')
   first=t if first is None else first;last=t;lastid=id;count+=1;s=t//1000
   d=seconds.setdefault(s,dict(p=price,buy=0.,sell=0.,n=0));d['p']=price;d['buy' if buy else 'sell']+=price*qty;d['n']+=1
 # Completed10second windows; all future reference prices are last actual trade <= second, max2second staleness.
 raw_seconds=seconds;seconds={};prev=None;events=[];prior=[]
 for t in range(first//1000,last//1000+1):
  if t in raw_seconds:prev=(t,raw_seconds[t])
  if prev and t-prev[0]<=2:seconds[t]=prev[1]
  if t%10 or t-20 not in seconds or t-10 not in seconds or t not in seconds:continue
  current=[raw_seconds.get(k,dict(buy=0,sell=0,n=0)) for k in range(t-10,t)];previous=[raw_seconds.get(k,dict(buy=0,sell=0,n=0)) for k in range(t-20,t-10)]
  b=sum(x['buy'] for x in current);s=sum(x['sell'] for x in current);total=b+s;old=sum(x['buy']+x['sell'] for x in previous);n=sum(x['n'] for x in current)
  if len(prior)>=60:
   med=statistics.median(prior[-60:]);imb=(b-s)/total if total else 0;response=(seconds[t]['p']/seconds[t-10]['p']-1)*10000;side=1 if imb>0 else -1
   if total>=2*med and abs(imb)>=.6 and n>=20:
    base=dict(at=t,decision_at_ms=(t+1)*1000,side=side,imbalance=imb,turnover=total,acceleration=total/max(old,1),past_response_bps=response)
    if total>=2*old and side*response>0:events.append({**base,'hypothesis':'AGGRESSION_ACCELERATION'})
    if abs(response)<=1:events.append({**base,'side':-side,'hypothesis':'ABSORPTION_REVERSAL'})
  prior.append(total)
 receipts=markouts(seconds,events);summary=[]
 for hypothesis in ('AGGRESSION_ACCELERATION','ABSORPTION_REVERSAL'):
  for session in ('ALL','00-08','08-16','16-24'):
   rows=[e for e in receipts if e['hypothesis']==hypothesis and (session=='ALL' or e['session_utc']==session)]
   summary.append(dict(hypothesis=hypothesis,session_utc=session,events=len(rows),horizons={str(h):dict(mean_reference_bps=statistics.mean(v) if v else None,median_reference_bps=statistics.median(v) if v else None,positive_pct=100*sum(x>0 for x in v)/len(v) if v else None,mean_minus_10bps_fee_floor=statistics.mean(v)-10 if v else None,mean_minus_16bps_base_proxy=statistics.mean(v)-16 if v else None,mean_minus_30bps_stress_proxy=statistics.mean(v)-30 if v else None) for h,v in [(h,[e['reference_markouts_bps'][str(h)] for e in rows]) for h in (30,60,180)]}))
 payload=dict(source=m,columns=columns,rows=count,first_ms=first,last_ms=last,missing_aggregate_ids=gaps,trade_seconds=len(raw_seconds),screened_10second_events=len(events),nonoverlap_events=len(receipts),summary=summary,verdict='Preliminary reference-price feasibility only; no executable quote/fill certification, separate dates required before strategy construction.',parameters=dict(window_seconds=10,history_windows=60,turnover_median_multiple=2,acceleration_multiple=2,minimum_abs_imbalance=.6,minimum_trades=20,absorption_max_abs_response_bps=1,nonoverlap_seconds=180),limitations=['Single predeclared day; three same-day sessions do not establish independent multi-day edge.','Buyer-maker flag determines aggressor side; aggregate trades not full L2 events.','10bps fee-only floor excludes spread/slippage/funding;16/30bps are explicit inherited proxies, not measured quotes.','bookTicker404 and bookDepth has no executable prices; trade reference markouts cannot be advertised as tradable PnL.','No tuning, no account strategy or live activation.'])
 (OUT/'flow-summary.json').write_text(json.dumps(payload,indent=2,allow_nan=False)+'\n');(OUT/'flow-events.json.gz').write_bytes(gzip.compress(json.dumps(receipts,separators=(',',':')).encode(),mtime=0));print(json.dumps(summary,indent=2))
if __name__=='__main__':run()
