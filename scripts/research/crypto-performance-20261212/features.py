"""Closed-bar inputs; minute-flow features are not paper/tick-data replication."""
from pathlib import Path
import sys,pickle,json,hashlib
from collections import defaultdict,Counter
from bisect import bisect_right
import numpy as np
import pandas as pd
ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'scripts/research/mission1'))
import crypto_prop_2step_data as data
from crypto_prop_2step_signals import aggregate,four_hour,Signal
from crypto_prop_ten_coin import pullbacks,macro_filter
from crypto_prop_idea import ema,atr
from crypto_prop_2step_campaign import Tape
from phase2_edge_discovery import personal_h4
from acquire import SYMBOLS,MONTHS
from grid import FAMILIES

CACHE=ROOT/'.tmp/crypto-performance-20261212'
START=data.epoch('2025-01-01'); SPLIT=data.epoch('2026-01-01'); END=data.epoch('2026-11-01'); H=3600

def opening_flow_side(bar,width,pressure,trend,threshold):
 o,h,l,c=bar;span=h-l
 if width<=0 or span<=0:return 0
 side=1 if pressure>=threshold else -1 if pressure<=-threshold else 0
 rejection=(c-l)/span if side>0 else (h-c)/span
 return side if side and trend==side and .1*width<=side*(c-o)<=width and rejection>=.7 else 0

def minute_flow(symbol):
 out={};receipts=[]
 for month in MONTHS:
  if month<'2025-01':continue
  name=f'{symbol}-1m-{month}.zip';path=CACHE/'minutes'/name
  rows,digest=data.checked_csv(path,f'{data.URL}/klines/{symbol}/1m/{name}')
  grouped=defaultdict(lambda:[0.,0.,0.,0.,0,0])
  expected=data.epoch(month+'-01');end=data.monthly_end(month)
  for r in rows:
   raw=int(r[0]);at=raw//1000
   if raw%1000 or at!=expected or int(r[6])!=raw+60_000-1:raise ValueError(f'Minute continuity {symbol} {month} {at} {expected}')
   expected+=60
   o,h,l,c,v=map(float,r[1:6]);q=float(r[7]);buy=float(r[10])
   if not np.isfinite([o,h,l,c,v,q,buy]).all() or not 0<l<=min(o,c)<=max(o,c)<=h or not 0<=buy<=q or v<0:raise ValueError('Invalid minute flow inputs')
   minute=(at//60)%60;item=grouped[at//H*H]
   if minute in (0,15,30,45):item[0]+=2*buy-q;item[1]+=q;item[4]+=1
   if minute in (7,22,37,52):item[2]+=2*buy-q;item[3]+=q;item[5]+=1
  if expected!=end:raise ValueError('Incomplete minute month')
  for at,x in grouped.items():
   if x[4:]!=[4,4] or min(x[1],x[3])<=0:raise ValueError('Missing clock phase flow')
   out[at]=(x[0]/x[1],x[2]/x[3])
  receipts.append(dict(symbol=symbol,month=month,sha256=digest,rows=len(rows)))
 return out,receipts

def build():
 # This loader never accesses November or the sealed December inputs.
 data.MONTHS=MONTHS
 raw,receipts=data.load_campaign(SYMBOLS,variable_funding=True)
 tape=Tape(raw,SYMBOLS)
 clock=np.array(list(tape.trade[SYMBOLS[0]]),dtype=np.int64)
 assert clock[0]==data.epoch('2024-10-01') and clock[-1]+H==END
 T=len(clock);n=len(SYMBOLS)
 quote=np.empty((T,n,4));mark=np.empty_like(quote);funding=np.zeros((T,n));width=np.zeros((T,n));trails=np.zeros((T,n))
 h4dir=np.zeros((T,n),dtype=np.int8);volgate=np.zeros((T,n),dtype=np.bool_)
 base=defaultdict(list);personal=personal_h4(tape,SYMBOLS)
 for at,group in personal.items():base[at].extend(group)
 for si,symbol in enumerate(SYMBOLS):
  bars=list(tape.trade[symbol].values());vol=np.asarray([x or 0. for x in atr(bars,14)])
  quote[:,si]=[[b[k] for k in ('o','h','l','c')] for b in bars]
  mark[:,si]=[[tape.mark[symbol][b['t']][k] for k in ('o','h','l','c')] for b in bars]
  funding[:,si]=[tape.funding[symbol].get(int(t),(0,0))[1] for t in clock]
  width[:,si]=vol
  h4=aggregate(bars,4);cl=[b['c'] for b in h4];fast=ema(cl,24);slow=ema(cl,72);hclock=[b['t']+4*H for b in h4]
  # Arrays are aligned to the OPEN at t, hence only bars closed at/before t.
  for i,t in enumerate(clock):
   j=bisect_right(hclock,int(t))-1
   if j>=71:h4dir[i,si]=1 if fast[j]>slow[j] else -1
  vp=pd.Series(vol/quote[:,si,3]);lo=vp.rolling(720,min_periods=720).quantile(.2).shift(1);hi=vp.rolling(720,min_periods=720).quantile(.8).shift(1)
  volgate[1:,si]=(vp.iloc[:-1].to_numpy()>=lo.iloc[1:].to_numpy())&(vp.iloc[:-1].to_numpy()<=hi.iloc[1:].to_numpy())
  old,trail=four_hour(symbol,bars)
  for at,group in old.items():
   if START<=at<END:base[at].extend(group)
  for at,s in pullbacks(symbol,bars,START,END):base[at].append(s)
  trailclock=sorted(trail)
  for i,t in enumerate(clock):
   j=bisect_right(trailclock,int(t))-1
   if j>=0:trails[i,si]=trail[trailclock[j]]
  print('Hourly features',symbol,flush=True)
 control=macro_filter(tape.trade,{at:[s for s in g if s.engine in FAMILIES[:3]] for at,g in base.items()},SYMBOLS)
 signals={(f,v):defaultdict(list) for f in (*FAMILIES,'OFF_PHASE_FLOW') for v in range(3)}
 def convert(s):return (SYMBOLS.index(s.symbol),s.side,float(s.stop),bool(s.fill_relative),s.engine)
 for at,group in base.items():
  if not START<=at<END:continue
  i=(at-int(clock[0]))//H
  for s in group:
   si=SYMBOLS.index(s.symbol);item=convert(s)
   signals[(s.engine,0)][i].append(item)
   if h4dir[i,0]==s.side:signals[(s.engine,1)][i].append(item)
   if volgate[i,si]:signals[(s.engine,2)][i].append(item)
 flows={};minute_receipts=[]
 for symbol in SYMBOLS:
  flows[symbol],manifest=minute_flow(symbol);minute_receipts.extend(manifest)
  print('Minute flow features',symbol,flush=True)
 for i,t in enumerate(clock):
  at=int(t)
  if not START+H<=at<END:continue
  previous=at-H
  for variant,threshold in enumerate((.15,.25,.35)):
   candidates=[];btcside=0
   for si,symbol in enumerate(SYMBOLS):
    if previous not in flows[symbol]:continue
    o,h,l,c=quote[i-1,si];a=width[i-1,si];span=h-l
    if a<=0 or span<=0:continue
    flow,offphase=flows[symbol][previous]
    for family,pressure in ((FAMILIES[4],flow),('OFF_PHASE_FLOW',offphase)):
     side=opening_flow_side((o,h,l,c),a,pressure,h4dir[i,si],threshold)
     if side:
      signals[(family,variant)][i].append((si,side,1.5*a,True,family))
      if family==FAMILIES[4] and si==0:btcside=side
   if btcside:
    btc_move=btcside*(quote[i-1,0,3]-quote[i-1,0,0])/width[i-1,0]
    for si in range(1,n):
     a=width[i-1,si]
     if a<=0 or h4dir[i,si]!=btcside:continue
     peer=btcside*(quote[i-1,si,3]-quote[i-1,si,0])/a
     if 0<peer<btc_move:candidates.append((btc_move-peer,si))
    for lag,si in sorted(candidates,key=lambda x:(-x[0],x[1]))[:2]:
     signals[(FAMILIES[5],variant)][i].append((si,btcside,1.5*width[i-1,si],True,FAMILIES[5]))
 controls={i:[convert(s) for s in g] for at,g in control.items() if START<=at<END for i in [(at-int(clock[0]))//H]}
 pack=dict(clock=clock,quote=quote,mark=mark,funding=funding,atr=width,h4atr=trails,signals=dict(signals),control=controls,
  receipts=receipts,minute_receipts=minute_receipts,symbols=SYMBOLS)
 CACHE.mkdir(parents=True,exist_ok=True)
 cache=CACHE/'features.pkl';cache.write_bytes(pickle.dumps(pack,protocol=5))
 report=dict(schema='crypto-performance-inputs/v1',hourly=receipts,minutes=minute_receipts,
  first=int(clock[0]),last_exclusive=END,cache_sha256=hashlib.sha256(cache.read_bytes()).hexdigest(),
  signals={f'{f}:{v}':sum(len(x) for x in g.values()) for (f,v),g in signals.items()})
 (ROOT/'docs/research/crypto-performance-20261212/inputs.json').write_text(json.dumps(report,indent=2))
 return pack

if __name__=='__main__':build()
