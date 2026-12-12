"""Offline quote-path study: distinguish entry edge from the 3-second exit constraint."""
import argparse,hashlib,json,pathlib,zipfile,itertools
import numpy as np
import pandas as pd
P=argparse.ArgumentParser();P.add_argument('--archive',required=True);P.add_argument('--out',required=True);a=P.parse_args()
archive=pathlib.Path(a.archive);digest=hashlib.sha256(archive.read_bytes()).hexdigest()
if digest!='a131b2c531a58c5e4470f9b65afea4d7894816d7c7bfd580dba70dbe877dc981':raise ValueError('UNPINNED_QUOTE_ARCHIVE')
days=['05','06','07','13','14','15','20','21','22','27','28','29']
windows={d:(pd.Timestamp('2026-10-'+d+'T12:58:00Z').value//1000000,pd.Timestamp('2026-10-'+d+'T15:00:00Z').value//1000000) for d in days}
parts={d:[] for d in days}
with zipfile.ZipFile(archive) as z:
 member=next(n for n in z.namelist() if n.lower().endswith('.csv'))
 for chunk in pd.read_csv(z.open(member),usecols=['Timestamp','Bid','Ask'],chunksize=200000):
  ms=pd.to_datetime(chunk.Timestamp,utc=True,format='mixed').dt.as_unit('ms').astype('int64').to_numpy();b=chunk.Bid.to_numpy();ask=chunk.Ask.to_numpy()
  for d,(lo,hi) in windows.items():
   mask=(ms>=lo)&(ms<hi)
   if mask.any():parts[d].append(np.column_stack((ms[mask],b[mask],ask[mask])))
data={}
for d,p in parts.items():
 if not p:raise ValueError('MISSING_SESSION:'+d)
 q=np.concatenate(p);t=q[:,0].astype(np.int64);bid=q[:,1];ask=q[:,2]
 if np.any(np.diff(t)<0) or np.any(ask<bid):raise ValueError('BAD_QUOTES')
 mid=(bid+ask)/2
 ix=np.searchsorted(t,np.arange(windows[d][0]+120000,windows[d][1]-180000,1000));ix=np.unique(ix[ix<len(t)])
 p5=np.searchsorted(t,t[ix]-5000,side='right')-1;p30=np.searchsorted(t,t[ix]-30000,side='right')-1
 move5=mid[ix]-mid[p5];move30=mid[ix]-mid[p30];spread=ask[ix]-bid[ix]
 # A causal scale from the trailing 60-second range of 1-second quote samples.
 series=pd.Series(mid[ix]);scale=(series.rolling(60,min_periods=45).max()-series.rolling(60,min_periods=45).min()).to_numpy()
 data[d]=(t,bid,ask,ix,move5,move30,spread,scale)
def run(cfg,ds,cost):
 family,horizon,threshold,reward=cfg;values=[];perDay=[]
 for d in ds:
  t,bid,ask,ix,m5,m30,spread,scale=data[d];valid=np.isfinite(scale)&(scale>.3)&(spread<.2*scale)
  direction=np.sign(m5)
  if family=='IMPULSE':valid&=(direction*m30>threshold*scale)&(np.abs(m5)>threshold*scale)
  elif family=='REVERSAL':valid&=(direction*m30< -threshold*scale)&(np.abs(m5)>threshold*scale)
  elif family=='FADE':valid&=(np.abs(m30)>threshold*scale)&(direction*m30>0);direction=-np.sign(m30)
  else:raise ValueError(family)
  last=-1;daily=[]
  for k in np.flatnonzero(valid):
   i=ix[k];sign=direction[k]
   if t[i]<last or sign==0:continue
   e=np.searchsorted(t,t[i]+200)
   if e>=len(t) or t[e]-t[i]>1000:continue
   slip=.02*cost;fee=.07*cost;entry=(ask[e] if sign>0 else bid[e])+sign*slip
   dist=max(.15,.25*scale[k]);target=entry+sign*dist*reward;stop=entry-sign*dist
   j=np.searchsorted(t,t[e]+horizon*1000)
   if j>=len(t):continue
   px=bid if sign>0 else ask;segment=px[e:j+1];hits=np.flatnonzero((sign*(segment-stop)<=0)|(sign*(segment-target)>=0))
   if len(hits):j=e+int(hits[0])
   exit=px[j]-sign*slip;pnl=sign*(exit-entry)-fee;daily.append(pnl/(dist+fee+slip));last=t[j]+5000
  values.extend(daily);perDay.append([d,len(daily),sum(daily)])
 gains=sum(x for x in values if x>0);losses=-sum(x for x in values if x<0);eq=np.cumsum([0]+values);dd=float(np.max(np.maximum.accumulate(eq)-eq))
 return dict(trades=len(values),netR=sum(values),pf=gains/losses if losses else None,ddR=dd,days=perDay)
grid=list(itertools.product(['IMPULSE','REVERSAL','FADE'],[3,15,30,60,120],[.12,.25],[1,1.75]))
rows=[dict(config=c,development=run(c,days[:6],1)) for c in grid]
pool=sorted([r for r in rows if r['development']['trades']>=20 and r['development']['netR']>0],key=lambda r:r['development']['netR']/max(1,r['development']['ddR']),reverse=True)
selected=[]
for family,horizon in itertools.product(['IMPULSE','REVERSAL','FADE'],[3,15,30,60,120]):
 selected.extend([r for r in pool if r['config'][:2]==(family,horizon)][:2])
for r in selected:
 r['developmentStress']=run(r['config'],days[:6],2);r['transfer']=run(r['config'],days[6:],1);r['transferStress']=run(r['config'],days[6:],2)
 r['pass']=all(m['trades']>=20 and m['netR']>0 and (m['pf'] or 0)>=1.1 for m in [r['development'],r['developmentStress'],r['transfer'],r['transferStress']])
 print('GOLD_CANDIDATE',json.dumps(r),flush=True)
pathlib.Path(a.out).write_text(json.dumps(dict(archiveSha256=digest,developmentDays=days[:6],transferDays=days[6:],allDevelopment=rows,selected=selected,limitations=['Quote reference only; 200ms assumed entry latency and cost reserve','Single leg; no basket, actual broker margin or position sizing','Dates previously accessible, not a sealed holdout','Offline test only, no runtime authorization']),indent=2))
print('GOLD_RESULT',len(grid),len(selected),sum(r['pass'] for r in selected),flush=True)
