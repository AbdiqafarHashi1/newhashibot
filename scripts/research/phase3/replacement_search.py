"""Phase 3 replacement discovery. Frozen development ranking; later months never select.
Native bid/ask reference, no runtime or promotion authority."""
import argparse,ctypes,hashlib,itertools,json,pathlib,sys
import numpy as np
import pandas as pd
ROOT=pathlib.Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'scripts/research/launch'))
import broker_search as broker
import search
MONTHS=['2026-08','2026-09','2026-10','2026-11']
FAMILIES=['donchian','trend_pullback','band_reentry','rsi2','momentum','squeeze','sweep_retest','london_range_break','compression_release','opening_fade','trend_reversal','daily_bias']
STYLES={'INTRADAY':([15,30],[12,24],[1.2,2.0],[1.25,2.5],[8,16]),'SWING':([60,240],[12,24],[1.5,2.5],[1.5,3.0],[6,12])}
class ReplacementData(broker.BrokerData):
 def feature(self,family,minutes,n,minimumAtrFraction=0):
  key=(family,minutes,n,minimumAtrFraction)
  if key in self.cache:return self.cache[key],self.atr[minutes]
  signals=[];atrs=[]
  for base in self.frames:
   tf=base.resample(f'{minutes}min',label='right',closed='left').agg({'o':'first','h':'max','l':'min','c':'last','v':'sum'}).dropna()
   count=base.c.resample(f'{minutes}min',label='right',closed='left').count().reindex(tf.index)
   # Real observed buckets only, require substantial coverage for entry. No synthetic prices.
   valid=count>=max(1,int(minutes/5*.8));c=tf.c;prev=c.shift()
   tr=pd.concat([tf.h-tf.l,(tf.h-prev).abs(),(tf.l-prev).abs()],axis=1).max(axis=1)
   atr=tr.ewm(alpha=1/14,adjust=False,min_periods=20).mean();fast=c.ewm(span=n,adjust=False,min_periods=n).mean();slow=c.ewm(span=n*3,adjust=False,min_periods=n*3).mean()
   hi=tf.h.shift().rolling(n).max();lo=tf.l.shift().rolling(n).min();trend=(fast-slow)/atr;body=(c-tf.o)/atr
   d=c.diff();gain=d.clip(lower=0).ewm(alpha=.5,adjust=False,min_periods=5).mean();loss=(-d.clip(upper=0)).ewm(alpha=.5,adjust=False,min_periods=5).mean();rsi=100*gain/(gain+loss).replace(0,np.nan)
   mean=c.rolling(n).mean();std=c.rolling(n).std(ddof=0);lower=mean-2*std;upper=mean+2*std
   if family=='donchian':buy=(c>hi)&(trend>.2);sell=(c<lo)&(trend<-.2)
   elif family=='trend_pullback':buy=(trend>.5)&(tf.l<fast)&(c>fast)&(body>.1);sell=(trend<-.5)&(tf.h>fast)&(c<fast)&(body<-.1)
   elif family=='band_reentry':buy=(prev<lower.shift())&(c>lower)&(body>0)&(trend.abs()<1);sell=(prev>upper.shift())&(c<upper)&(body<0)&(trend.abs()<1)
   elif family=='rsi2':buy=(c>slow)&(rsi<10);sell=(c<slow)&(rsi>90)
   elif family=='momentum':
    roc=(c-c.shift(n))/atr;buy=(roc>1.5)&(roc.shift()<=1.5)&(c>slow);sell=(roc< -1.5)&(roc.shift()>=-1.5)&(c<slow)
   elif family=='squeeze':
    ready=(std/atr).shift().rolling(n).min()<.8;buy=(c>hi)&ready&(tf.v>tf.v.shift().rolling(n).mean());sell=(c<lo)&ready&(tf.v>tf.v.shift().rolling(n).mean())
   elif family=='sweep_retest':buy=(tf.l.shift()<lo.shift())&(prev>lo.shift())&(c>tf.h.shift());sell=(tf.h.shift()>hi.shift())&(prev<hi.shift())&(c<tf.l.shift())
   elif family=='compression_release':
    compressed=(tf.h-tf.l).shift().rolling(4).mean()<.8*atr.shift();buy=compressed&(c>hi)&(body>.45);sell=compressed&(c<lo)&(body<-.45)
   elif family=='trend_reversal':
    buy=(trend.shift()<-1)&(c>tf.h.shift())&(body>.5)&(rsi>55);sell=(trend.shift()>1)&(c<tf.l.shift())&(body<-.5)&(rsi<45)
   elif family in ('london_range_break','opening_fade'):
    if minutes>60:buy=sell=pd.Series(False,index=tf.index)
    else:
     local=(tf.index-pd.Timedelta(minutes=minutes)).tz_convert('Europe/London');day=local.floor('D');asia=local.hour<8;active=(local.hour>=8)&(local.hour<12)
     ah=tf.h.where(asia).groupby(day).transform('max');al=tf.l.where(asia).groupby(day).transform('min')
     if family=='london_range_break':buy=active&(c>ah)&(prev<=ah)&(body>0);sell=active&(c<al)&(prev>=al)&(body<0)
     else:buy=active&(tf.l<al)&(c>al)&(body>0);sell=active&(tf.h>ah)&(c<ah)&(body<0)
   elif family=='daily_bias':
    daily=base.resample('1D',label='right',closed='left').agg({'o':'first','h':'max','l':'min','c':'last'}).dropna()
    bias=(daily.c-daily.o).reindex(tf.index,method='ffill')
    buy=(bias>0)&(tf.l<fast)&(c>fast)&(body>0);sell=(bias<0)&(tf.h>fast)&(c<fast)&(body<0)
   else:raise ValueError(family)
   side=pd.Series(0,index=tf.index,dtype=np.int8);valid=valid&(atr/c>=minimumAtrFraction)
   side.loc[(buy&valid).fillna(False)]=1;side.loc[(sell&valid).fillna(False)]=-1
   signals.append(side.reindex(self.clock,fill_value=0).to_numpy(dtype=np.int8));atrs.append(atr.reindex(self.clock,method='ffill').to_numpy())
  self.cache[key]=np.ascontiguousarray(np.column_stack(signals),dtype=np.int8);self.atr[minutes]=np.ascontiguousarray(np.column_stack(atrs),dtype=np.float64);return self.cache[key],self.atr[minutes]
def screen(data,c,start,end,run,scale):
 signal,atr=data.feature(c['family'],c['timeframe'],c['lookback']);begin=max(1,int(np.searchsorted(data.t,search.stamp(start))));finish=int(np.searchsorted(data.t,search.stamp(end)))
 out=np.zeros(10);trades=np.zeros((50000,9));D=ctypes.POINTER(ctypes.c_double);ptr=lambda a:a.ctypes.data_as(D)
 # 0.5% reference risk, explicit conservative adverse cost. Native ask/bid already includes spread.
 rc=run(len(data.t),len(data.symbols),*[ptr(a) for a in data.native],ptr(atr),signal.ctypes.data_as(ctypes.POINTER(ctypes.c_byte)),ptr(data.t),ptr(data.contracts),ptr(data.ticks),data.inverse.ctypes.data_as(ctypes.POINTER(ctypes.c_int)),begin,finish,.5,10,c['stop'],c['rr'],c['hold']*c['timeframe']*60000,3.5*scale,.15*scale,10000,ptr(out),ptr(trades),len(trades))
 if rc or out[4]>len(trades):raise RuntimeError('BROKER_SCREEN_FAILURE')
 # Only realized closes are counted; open end positions prevent qualification.
 ledger=trades[:int(out[4])];net=float(ledger[:,6].sum());pf=float(out[2]/out[3]) if out[3]>0 else None
 return dict(trades=int(out[4]),returnPct=net/100,dd=float(out[1]),pf=pf,open=int(out[9]),failed=bool(out[7]))
def main():
 p=argparse.ArgumentParser();p.add_argument('--symbol',required=True);p.add_argument('--data',required=True);p.add_argument('--out',required=True);a=p.parse_args()
 data=ReplacementData(pathlib.Path(a.data),MONTHS,[a.symbol]);run=broker.engine();rows=[]
 for style,(tfs,ns,stops,rrs,holds) in STYLES.items():
  grid=[dict(style=style,family=f,timeframe=tf,lookback=n,stop=st,rr=rr,hold=h) for f,tf,n,st,rr,h in itertools.product(FAMILIES,tfs,ns,stops,rrs,holds) if not(tf>60 and f in ('opening_fade','london_range_break'))]
  for c in grid:
   aug=screen(data,c,'2026-08-01','2026-09-01',run,1);sep=screen(data,c,'2026-09-01','2026-10-01',run,1)
   rows.append(dict(configuration=c,development=[aug,sep]))
  print('DEVELOPMENT',a.symbol,style,len(grid),flush=True)
 # Rank by weakest development month. Require positive and nontrivial closed samples in both.
 selected=[]
 for style in STYLES:
  for family in FAMILIES:
   pool=[r for r in rows if r['configuration']['style']==style and r['configuration']['family']==family and all(m['trades']>=8 and m['returnPct']>0 and (m['pf'] or 0)>1 and not m['failed'] for m in r['development'])]
   pool.sort(key=lambda r:(min(m['returnPct']/max(1,m['dd']) for m in r['development']),sum(m['returnPct'] for m in r['development'])),reverse=True)
   selected.extend(pool[:3])
 freeze=hashlib.sha256(json.dumps([r['configuration'] for r in selected],sort_keys=True).encode()).hexdigest()
 print('FROZEN',a.symbol,len(selected),freeze,flush=True)
 for r in selected:
  c=r['configuration'];r['developmentStress']=[screen(data,c,'2026-08-01','2026-09-01',run,2),screen(data,c,'2026-09-01','2026-10-01',run,2)]
  r['october']=[screen(data,c,'2026-10-01','2026-11-01',run,k) for k in (1,2)]
  r['november']=[screen(data,c,'2026-11-01','2026-12-01',run,k) for k in (1,2)]
  allm=r['development']+r['developmentStress']+r['october']+r['november']
  r['researchPass']=all(m['trades']>=8 and m['returnPct']>0 and (m['pf'] or 0)>=1.1 and m['dd']<=8 and not m['failed'] and m['open']==0 for m in allm)
  print('CANDIDATE',json.dumps(r,separators=(',',':')),flush=True)
 report=dict(symbol=a.symbol,gridCount=len(rows),frozenSelectionHash=freeze,selected=selected,allDevelopment=rows,sourceManifests=data.manifests,limitations=['Reference broker, not actual prop fills','Four months previously accessible, not independently sealed','5m stop-first scenario; commissions/slippage and carry reserve modeled','One symbol independent, not portfolio or full mode qualification','No production promotion'])
 pathlib.Path(a.out).write_text(json.dumps(report,indent=2))
 print('RESULT',a.symbol,'tested',len(rows),'selected',len(selected),'passed',sum(r['researchPass'] for r in selected),flush=True)
if __name__=='__main__':main()
