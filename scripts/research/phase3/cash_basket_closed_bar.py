"""Offline five-leg cash-basket study on pinned native bid/ask ticks.
No broker connection. Independent entry families inspired by public EA design concepts,
not copied code, no averaging down or martingale. All five legs share one risk envelope.
"""
import argparse, hashlib, json, pathlib, zipfile, itertools
import numpy as np
import pandas as pd
P=argparse.ArgumentParser();P.add_argument('--archive',required=True);P.add_argument('--out',required=True);a=P.parse_args()
archive=pathlib.Path(a.archive);digest=hashlib.sha256(archive.read_bytes()).hexdigest()
if digest!='a131b2c531a58c5e4470f9b65afea4d7894816d7c7bfd580dba70dbe877dc981':raise ValueError('UNPINNED_QUOTE_ARCHIVE')
days=['05','06','07','13','14','15','20','21','22','27','28','29']
windows={d:(pd.Timestamp('2026-10-'+d+'T08:00:00Z').value//1000000,pd.Timestamp('2026-10-'+d+'T16:00:00Z').value//1000000) for d in days}
parts={d:[] for d in days}
with zipfile.ZipFile(archive) as z:
 member=next(n for n in z.namelist() if n.lower().endswith('.csv'))
 for chunk in pd.read_csv(z.open(member),usecols=['Timestamp','Bid','Ask'],chunksize=200000):
  ms=pd.to_datetime(chunk.Timestamp,utc=True,format='mixed').dt.as_unit('ms').astype('int64').to_numpy()
  bid=chunk.Bid.to_numpy();ask=chunk.Ask.to_numpy()
  for d,(lo,hi) in windows.items():
   mask=(ms>=lo)&(ms<hi)
   if mask.any():parts[d].append(np.column_stack((ms[mask],bid[mask],ask[mask])))
data={}
for d,p in parts.items():
 if not p:raise ValueError('MISSING_SESSION:'+d)
 q=np.concatenate(p);t=q[:,0].astype(np.int64);bid=q[:,1];ask=q[:,2]
 if np.any(np.diff(t)<0) or np.any(~np.isfinite(q)) or np.any(bid<=0) or np.any(ask<bid):raise ValueError('BAD_QUOTES')
 mid=(bid+ask)/2
 f=pd.DataFrame({'mid':mid},index=pd.to_datetime(t,unit='ms',utc=True))
 bars=f.mid.resample('1min',label='right',closed='left').ohlc().dropna()
 close=bars.close;fast=close.ewm(span=8,adjust=False,min_periods=12).mean();slow=close.ewm(span=21,adjust=False,min_periods=21).mean()
 prev=close.shift();atr=pd.concat([bars.high-bars.low,(bars.high-prev).abs(),(bars.low-prev).abs()],axis=1).max(axis=1).ewm(alpha=1/14,adjust=False,min_periods=14).mean()
 mean=close.rolling(20).mean();sd=close.rolling(20).std(ddof=0)
 z=(close-mean)/sd.replace(0,np.nan);hi=bars.high.shift().rolling(12).max();lo=bars.low.shift().rolling(12).min()
 # Sample only the last fully observed closed minute. Entry uses a later original quote.
 ix=np.searchsorted(t,np.arange(windows[d][0]+4*3600000,windows[d][1]-16*60000,5000));ix=np.unique(ix[ix<len(t)])
 p5=np.searchsorted(t,t[ix]-5000,side='right')-1;p15=np.searchsorted(t,t[ix]-15000,side='right')-1
 k=np.searchsorted(bars.index.as_unit('ms').asi8,t[ix],side='right')-1
 if np.any(k<0) or np.any(p15<0):raise ValueError('INSUFFICIENT_WARMUP')
 arr=lambda s:s.to_numpy()[k]
 fresh=(t[ix]-bars.index.as_unit('ms').asi8[k])<60000
 vol=arr(atr);spread=ask[ix]-bid[ix];m5=mid[ix]-mid[p5];m15=mid[ix]-mid[p15]
 common=fresh&np.isfinite(vol)&(vol>.25)&(spread<.15*vol)
 # Slower context from closed 5-minute bars, no future candles or backfilled prices.
 m5=f.mid.resample('5min',label='right',closed='left').ohlc().dropna()
 c5=m5.close;ef=c5.ewm(span=8,adjust=False,min_periods=12).mean();es=c5.ewm(span=21,adjust=False,min_periods=21).mean()
 d5=c5.diff();g=d5.clip(lower=0).ewm(alpha=.5,adjust=False,min_periods=5).mean();loss=(-d5.clip(upper=0)).ewm(alpha=.5,adjust=False,min_periods=5).mean()
 rsi=100*g/(g+loss).replace(0,np.nan);prior_high=m5.high.shift().rolling(6).max();prior_low=m5.low.shift().rolling(6).min()
 k5=np.searchsorted(m5.index.as_unit('ms').asi8,t[ix],side='right')-1
 m=lambda v:v.to_numpy()[k5]
 trend=np.sign(m(ef)-m(es));trend1=np.sign(arr(fast)-arr(slow))
 closed5=m5.index.as_unit('ms').asi8[k5]
 # A new closed-bar signal or a fresh aligned tick confirmation is required; no losing-position additions.
 fresh5=(t[ix]-closed5)<300000
 first15=(t[ix]-closed5)<15000
 common=common&fresh5
 sides={
  'M5_RSI_PULLBACK':np.where(common&first15&(m(c5)>m(es))&(m(rsi)<15),1,np.where(common&first15&(m(c5)<m(es))&(m(rsi)>85),-1,0)),
  'M5_TREND_M1_RECLAIM':np.where(common&(trend==trend1)&(trend*(arr(close)-arr(fast))>.05*vol)&(trend*m15>.04*vol),trend,0),
  'M5_CHANNEL_CLOSE':np.where(common&first15&(m(c5)>m(prior_high)),1,np.where(common&first15&(m(c5)<m(prior_low)),-1,0)),
  'M1_Z_TREND':np.where(common&(trend*arr(z)<-1.3)&(trend*m15>.035*vol),trend,0)
 }
 data[d]=(t,bid,ask,ix,vol,sides)
def run(cfg,ds,cost,capital=1000):
 family,target_base,stop_mult,horizon,exit_style,risk_pct=cfg
 equity=capital;peak=capital;dd=0;net=[];per=[];counts={};blocked=0;orders=0;holds=[];max_margin=0
 slip=.02*cost;fee_per_oz=.07*cost;latency=200 if cost==1 else 400;leverage=400
 for d in ds:
  t,bid,ask,ix,vol,sides=data[d];sidearr=sides[family];until=-1;daily_start=equity;day_net=[];locked=False
  for k in np.flatnonzero(sidearr):
   i=ix[k];sign=int(sidearr[k])
   if locked or t[i]<until:continue
   if equity<=daily_start*.96 or equity<=peak*.8:break
   dist=max(.35,stop_mult*vol[k])
   # Size five equal children within one risk budget and 25% scenario margin.
   first=np.searchsorted(t,t[i]+latency)
   if first>=len(t):continue
   ref=ask[first] if sign>0 else bid[first]
   risk_room=min(equity*risk_pct/100,equity-daily_start*.96,equity-peak*.8)
   oz_per_leg=min(3,int(risk_room/(5*(dist+2*slip+fee_per_oz+(ask[first]-bid[first])))),int(equity*.25*leverage/(5*ref)))
   if oz_per_leg<1:blocked+=1;continue
   # Scenario fills are staggered, 0.01 lot = 1 oz per child. No averaging down.
   entry_indices=np.searchsorted(t,t[first]+np.arange(5)*latency)
   if entry_indices[-1]>=len(t) or t[entry_indices[-1]]-t[i]>3500:continue
   px=bid if sign>0 else ask;ep=(ask if sign>0 else bid)[entry_indices]+sign*slip
   stop=ep[0]-sign*dist
   # Cancel remaining children if shared stop reached while filling. Account for already filled legs.
   stop_hits=np.flatnonzero(sign*(px[first:entry_indices[-1]+1]-stop)<=0)
   filled=5;forced=None
   if len(stop_hits):
    forced=first+int(stop_hits[0]);filled=int(np.searchsorted(entry_indices,forced,side='right'))
    if filled==0:continue
   ei=entry_indices[:filled];ep=ep[:filled];start=ei[-1]
   amount=filled*oz_per_leg;avg=float(ep.mean())
   # Worst planned risk must not exceed pre-authorized money; don't assume later fills at a better price.
   # An adverse fill overrun is recorded and closed immediately, not erased.
   planned=amount*(sign*(avg-stop)+slip+fee_per_oz)
   if planned>risk_room:forced=start
   target=target_base*oz_per_leg
   end=np.searchsorted(t,t[start]+horizon*1000)
   if end>=len(t):end=len(t)-1
   j=end;reason='TIME'
   segment=px[start:end+1]
   marks=(sign*(segment-avg)-slip-fee_per_oz)*amount
   stop_ix=np.flatnonzero((sign*(segment-stop)<=0)|(marks<=-risk_room))
   target_ix=np.flatnonzero(marks>=target)
   trail_ix=np.array([],dtype=int)
   if exit_style=='TRAIL':
    highest=np.maximum.accumulate(marks)
    trail_ix=np.flatnonzero((highest>=target*.65)&(marks<=np.maximum(target*.15,highest-target*.35)))
   hits=[(int(v[0]),label) for v,label in [(stop_ix,'STOP'),(target_ix,'CASH_TARGET'),(trail_ix,'PROFIT_LOCK')] if len(v)]
   if hits:
    offset,reason=min(hits,key=lambda x:(x[0],x[1]!='STOP'));j=start+offset
   if forced is not None:j=forced;reason='FILL_ABORT'
   close_ix=np.minimum(len(t)-1,np.searchsorted(t,t[j]+latency+np.arange(filled)*latency))
   pnl=float(((px[close_ix]-ep)*sign-slip-fee_per_oz).sum()*oz_per_leg)
   minmark=min(0,float(marks[:max(1,j-start+1)].min()),pnl)
   dd=max(dd,100*(peak-(equity+minmark))/peak)
   max_margin=max(max_margin,100*amount*avg/leverage/equity)
   equity+=pnl;peak=max(peak,equity);dd=max(dd,100*(peak-equity)/peak)
   orders+=filled;net.append(pnl);day_net.append(pnl);holds.append((t[close_ix[-1]]-t[first])/1000)
   counts[reason]=counts.get(reason,0)+1
   until=t[close_ix[-1]]+5000
   if equity<=daily_start*.96 or equity<=peak*.8:locked=True
  per.append({'day':d,'baskets':len(day_net),'net':sum(day_net)})
 gains=sum(x for x in net if x>0);losses=-sum(x for x in net if x<0)
 return dict(baskets=len(net),orders=orders,netUSD=equity-capital,returnPct=(equity/capital-1)*100,pf=gains/losses if losses else None,winRate=100*sum(x>0 for x in net)/len(net) if net else None,ddPct=dd,maxMarginPct=max_margin,medianHoldSeconds=float(np.median(holds)) if holds else None,blockedSizing=blocked,exits=counts,days=per)
# Fixed initial hypotheses. No tuning against transfer days.
grid=list(itertools.product(['M5_RSI_PULLBACK','M5_TREND_M1_RECLAIM','M5_CHANNEL_CLOSE','M1_Z_TREND'],[5,15],[.6,1.0],[180,900],['FIXED','TRAIL'],[1.0,1.5]))
rows=[dict(config=c,development=run(c,days[:6],1)) for c in grid]
selected=[]
for family in ['M5_RSI_PULLBACK','M5_TREND_M1_RECLAIM','M5_CHANNEL_CLOSE','M1_Z_TREND']:
 pool=[r for r in rows if r['config'][0]==family and r['development']['baskets']>=20 and r['development']['netUSD']>0]
 pool.sort(key=lambda r:r['development']['returnPct']/max(.25,r['development']['ddPct']),reverse=True)
 selected+=pool[:2]
for r in selected:
 c=r['config'];r['developmentStress']=run(c,days[:6],2);r['transfer']=run(c,days[6:],1);r['transferStress']=run(c,days[6:],2)
 r['pass']=all(m['baskets']>=20 and m['netUSD']>0 and (m['pf'] or 0)>=1.1 and m['ddPct']<=12 for m in [r['development'],r['developmentStress'],r['transfer'],r['transferStress']])
 print('BASKET_CANDIDATE',json.dumps(r),flush=True)
pathlib.Path(a.out).write_text(json.dumps(dict(archiveSha256=digest,developmentDays=days[:6],transferDays=days[6:],allDevelopment=rows,selected=selected,limitations=['12 selected intraday sessions with closed M5 context; not full-month performance','Public broker quote archive, modeled execution and cost; no actual broker order rejection or partial fill simulation beyond stop during staged entry','5 children each 1–3 ounces, cash target scales with per-child volume, shared hard stop, no martingale','Assumed USD account, 100oz contract, 0.01 lot, leverage 400, 25% scenario margin cap, latency 200/400ms between requests; actual terms differ','No news history, swaps, or live qualification','Earlier periods were accessible, not independently sealed']),indent=2))
best=sorted(rows,key=lambda x:x['development']['returnPct'],reverse=True)[:5]
print('BASKET_BEST',json.dumps(best),flush=True)
print('BASKET_RESULT',len(grid),len(selected),sum(r['pass'] for r in selected),flush=True)
