"""Freeze100 complete rapid transfers on native5m/15m retained data.

Ninety-five original formula templates plus five declared substitutes for
unavailable native trade/mark dislocation. Twenty selectors are rebuilt from
the transferred families. Source Turbo planner/manager owns the rapid exits.
"""
import sys,json,gzip,hashlib,inspect,pickle,zipfile
from pathlib import Path
import pandas as pd,numpy as np
import catalogue
from catalogue import ROOT,OUT,CACHE,START,SPLIT,END,shift,roll

SUBSTITUTIONS='''
 # Native mark OHLC is not available. Do not invent basis observations.
 # Replace A041-A045 before computing any cross-family selector.
 count=p['trade_count'];size=np.divide(v,count,out=np.zeros_like(v),where=count>0)
 cr=count/shift(roll(count,24));sr=size/shift(roll(size,24))
 replacements=[
  ('trade_count_climax_reversal',(cr>2)&(wicklo>.6)&(body>.3),(cr>2)&(wickhi>.6)&(body<-.3),'Trade-count expansion with a rejection wick and opposite-direction close.'),
  ('large_ticket_directional_start',(sr>2)&(body>.5)&(finish>.8),(sr>2)&(body<-.5)&(finish<.2),'Mean quote value per executed trade expands with a directional body.'),
  ('small_ticket_exhaustion',(cr>2)&(sr<.6)&(r6<0)&(body>.3),(cr>2)&(sr<.6)&(r6>0)&(body<-.3),'Many smaller-than-usual trades accompany a reversal of the six-bar price move.'),
  ('price_impact_absorption',(flow<-.1)&(cr>1.5)&(finish>.8)&(body>0),(flow>.1)&(cr>1.5)&(finish<.2)&(body<0),'Many aggressive opposing trades fail to displace the close in their direction; executed-flow absorption proxy.'),
  ('participation_breakout',(cr>1.5)&(sr>1.1)&(c>hi24),(cr>1.5)&(sr>1.1)&(c<lo24),'A24-bar extreme breaks with both trade-count and average-ticket expansion.'),
 ]
 for offset,(name,long,short,description) in enumerate(replacements,40):
  d=entries[offset];d['name']=name;d['description']=description;d['substitutes_unavailable_native_mark_rule']=d['id'];d['side']=np.where(long&~short,1,np.where(short&~long,-1,0)).astype(np.int8)
  d['score']=default_score
'''

def native_pack(frame):
 old=pickle.loads((CACHE/'pack.pkl').read_bytes());symbols=old['symbols'];T=(END-START)//(frame*60)
 q=np.empty((T,len(symbols),4));volume=np.empty((T,len(symbols)));buy=np.empty_like(volume);count=np.empty_like(volume);man=[]
 for si,symbol in enumerate(symbols):
  pieces=[]
  for r in old['minute_receipts']:
   if r['symbol']!=symbol:continue
   assert r['month']<'2026-11'
   path=ROOT/'.tmp/crypto-performance-20261212/minutes'/f"{symbol}-1m-{r['month']}.zip";raw=path.read_bytes()
   if hashlib.sha256(raw).hexdigest()!=r['sha256']:raise ValueError('Minute SHA mismatch')
   with zipfile.ZipFile(path) as z:
    with z.open(z.namelist()[0]) as f:arr=pd.read_csv(f,header=0,usecols=[0,1,2,3,4,5,7,8,10],dtype=float).to_numpy()
   if not np.all(np.diff(arr[:,0])==60000) or len(arr)%frame:raise ValueError('Native continuity')
   x=arr.reshape(-1,frame,9)
   pieces.append(np.column_stack([x[:,0,0],x[:,0,1],x[:,:,2].max(axis=1),x[:,:,3].min(axis=1),x[:,-1,4],x[:,:,6].sum(axis=1),x[:,:,7].sum(axis=1),x[:,:,8].sum(axis=1)]))
   man.append(dict(symbol=symbol,month=r['month'],sha256=r['sha256']))
  merged=np.concatenate(pieces)
  if len(merged)!=T or not np.array_equal(merged[:,0],np.arange(START*1000,END*1000,frame*60000)):raise ValueError('Native full clock')
  q[:,si]=merged[:,1:5];volume[:,si]=merged[:,5];count[:,si]=merged[:,6];buy[:,si]=merged[:,7]
  print('RAPID_FEATURE_INPUT',frame,symbol,flush=True)
 clock=np.arange(START,END,frame*60,dtype=np.int64);hi=(clock-int(old['clock'][0]))//3600
 lastfund=old['last_realized_funding'][hi]
 tr=np.maximum(q[:,:,1]-q[:,:,2],np.maximum(np.abs(q[:,:,1]-shift(q[:,:,3])),np.abs(q[:,:,2]-shift(q[:,:,3]))));tr[0]=q[0,:,1]-q[0,:,2]
 atr=pd.DataFrame(tr).ewm(alpha=1/14,adjust=False).mean().to_numpy()
 return dict(clock=clock,quote=q,mark=q,atr=atr,quote_volume=volume,taker_buy_quote=buy,trade_count=count,last_realized_funding=lastfund,symbols=symbols),man

def create(frame):
 p,receipts=native_pack(frame)
 source=inspect.getsource(catalogue.definitions)
 source=source.replace('entries=[]','default_score=np.abs(body);entries=[]')
 source=source.replace('score=np.abs(body) if score is None','score=default_score if score is None')
 source=source.replace('clock[:,None]>=START-H','clock[:,None]>=START-'+str(frame*60)).replace('clock[:,None]<END-H','clock[:,None]<END-'+str(frame*60))
 marker=' # Twenty prespecified ways to combine genuinely different inputs.'
 if marker not in source:raise ValueError('Template marker changed')
 source=source.replace(marker,SUBSTITUTIONS+'\n'+marker)
 generated='from catalogue import *\n\n'+source
 target=Path(__file__).with_name(f'rapid_definitions_{frame}m.py');target.write_text(generated)
 ns=dict(catalogue.__dict__);exec(compile(source,str(target),'exec'),ns)
 definitions=ns['definitions'](p)
 offers={};items=[];duplicates={}
 for d in definitions:
  out=[];last=np.full(len(p['symbols']),-100000);side=d['side'];a=p['atr'];c=p['quote'][:,:,3]
  for j in np.flatnonzero(np.any(side,axis=1)):
   if j+1>=len(p['clock']):continue
   choices=[]
   for s in np.flatnonzero(side[j]):
    if j-last[s]<d['cooldown_hours']:continue
    distance=max(d['stop_atr']*a[j,s],.0015*c[j,s])
    if not np.isfinite(distance) or distance>2.5*a[j,s] or distance<.5*a[j,s]:continue
    choices.append((float(d['score'][j,s]),int(s),int(side[j,s]),float(c[j,s]),float(c[j,s]-side[j,s]*distance),float(a[j,s])))
   for score,s,direction,reference,stop,atr in sorted(choices,key=lambda x:(-x[0],x[1]))[:3]:
    out.append([int(j+1),s,direction,reference,stop,atr,score]);last[s]=j
  ident=d['id'];offers[ident]=out
  digest=hashlib.sha256(json.dumps(out,separators=(',',':')).encode()).hexdigest()
  item={k:v for k,v in d.items() if k not in ('side','score')}
  item.update(frame_minutes=frame,offers=len(out),signal_sha256=digest,original_exit_superseded_by='source Turbo PARTIAL_RUNNER:8nativebar deadline;60%firstclose;fee-aware1.35risk first reward/2risk final floor;next-bar fee-BE+1R runner trail',clock_conversion='All numeric rolling horizons and cooldown are nativebar counts; fixedUTCclock/session/weekday variables remainwallclock.',native_mark_not_observed=True)
  if item['family']=='trade_mark_dislocation':item['family']='trade_count_and_average_ticket'
  if 'source_families' in item:item['source_families']=['trade_count_and_average_ticket' if x=='trade_mark_dislocation' else x for x in item['source_families']]
  if digest in duplicates:item['identical_offer_stream_to']=duplicates[digest]
  else:duplicates[digest]=ident
  items.append(item)
  print('RAPID_APPROACH',frame,ident,len(out),flush=True)
 raw=json.dumps(offers,separators=(',',':')).encode();path=CACHE/f'rapid-{frame}m-offers.json.gz';path.write_bytes(gzip.compress(raw,mtime=0))
 manifest=dict(schema='crypto-rapid100-transfer-catalogue/v1',frame_minutes=frame,complete_template_approaches=100,template_entry_rules=80,selection_architectures=20,independent_edges_claimed=False,native_mark_substitutions=['A041','A042','A043','A044','A045'],entry_source_identity='NEW_TRANSFER_RESEARCH_NOT_EXISTING_TURBO_STRATEGY',quote_equity_proxy=True,actual_hourly_funding_settlement_marks=True,first=START,split=SPLIT,end_exclusive=END,template_catalogue_sha256=hashlib.sha256((OUT/'catalogue.json').read_bytes()).hexdigest(),generated_definition_sha256=hashlib.sha256(generated.encode()).hexdigest(),offers_archive_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),items=items,input_archives=receipts)
 (OUT/f'rapid-{frame}m-catalogue.json').write_text(json.dumps(manifest,indent=2)+'\n')
 print('RAPID_CATALOGUE_FROZEN',frame,len(items),sum(x['offers'] for x in items),flush=True)

if __name__=='__main__':create(int(sys.argv[1]))
