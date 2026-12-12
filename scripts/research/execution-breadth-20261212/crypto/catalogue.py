"""A frozen catalogue of 80 entry hypotheses and 20 selection architectures.

This is 100 complete approaches, NOT 100 independent economic edges.  All
features use completed hourly observations. Offers are shifted to next open.
No November/December 2026 observations are opened. No internet/data retrieval.
"""
from pathlib import Path
import csv,hashlib,json,pickle,zipfile,io
from collections import Counter,defaultdict
import numpy as np
import pandas as pd

ROOT=Path(__file__).resolve().parents[4]
OUT=ROOT/'docs/research/execution-breadth-20261212/crypto'
CACHE=ROOT/'.tmp/execution-breadth-20261212/crypto'
OLD=ROOT/'.tmp/crypto-performance-20261212/features.pkl'
H=3600; DAY=86400; START=1735689600; SPLIT=1767225600; END=1793491200

def shift(a,n=1):
 b=np.full_like(a,np.nan,dtype=float)
 if n:b[n:]=a[:-n]
 else:b[:]=a
 return b

def roll(a,n,kind='mean'):
 return getattr(pd.DataFrame(a).rolling(n,min_periods=n),kind)().to_numpy()

def ema(a,n):return pd.DataFrame(a).ewm(span=n,adjust=False,min_periods=n).mean().to_numpy()
def sgn(a):return np.where(np.isfinite(a),np.sign(a),0).astype(np.int8)
def cross_up(a,b=0):return (a>b)&(shift(a)<=shift(np.broadcast_to(b,a.shape)))
def cross_down(a,b=0):return (a<b)&(shift(a)>=shift(np.broadcast_to(b,a.shape)))

def load():
 expected=json.loads((ROOT/'docs/research/crypto-performance-20261212/inputs.json').read_text())['cache_sha256']
 digest=hashlib.sha256(OLD.read_bytes()).hexdigest()
 if digest!=expected:raise ValueError('Prior verified input cache hash mismatch')
 p=pickle.loads(OLD.read_bytes());clock=p['clock'];n=len(p['symbols'])
 assert clock[0]==1727740800 and clock[-1]+H==END
 v=np.zeros((len(clock),n));buy=np.zeros_like(v);trades=np.zeros_like(v);receipts=[];seen=np.zeros_like(v,dtype=bool)
 observed_funding=np.full_like(v,np.nan)
 for row in p['receipts']:
  if row['kind']=='fundingRate':
   assert row['month']<'2026-11'
   path=ROOT/'.tmp/crypto-prop-2step/fundingRate'/f"{row['symbol']}-fundingRate-{row['month']}.zip"
   raw=path.read_bytes()
   if hashlib.sha256(raw).hexdigest()!=row['sha256']:raise ValueError('Funding archive checksum')
   with zipfile.ZipFile(io.BytesIO(raw)) as z:rows=list(csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))))
   si=p['symbols'].index(row['symbol'])
   for r in rows:
    if not r[0].isdigit():continue
    i=(int(r[0])//1000-int(clock[0]))//H
    if 0<=i<len(clock):observed_funding[i,si]=float(r[2])
   continue
  if row['kind']!='klines':continue
  assert row['month']<'2026-11'
  path=ROOT/'.tmp/crypto-prop-2step/klines'/f"{row['symbol']}-1h-{row['month']}.zip"
  raw=path.read_bytes();actual=hashlib.sha256(raw).hexdigest()
  if actual!=row['sha256']:raise ValueError(f'Archive checksum mismatch {path.name}')
  with zipfile.ZipFile(io.BytesIO(raw)) as z:
   rows=list(csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))))
  if rows and not rows[0][0].isdigit():rows=rows[1:]
  si=p['symbols'].index(row['symbol'])
  for r in rows:
   at=int(r[0])//1000;i=(at-int(clock[0]))//H
   if at!=int(clock[i]):raise ValueError('Archive alignment')
   v[i,si]=float(r[7]);buy[i,si]=float(r[10]);trades[i,si]=float(r[8]);seen[i,si]=True
  receipts.append(dict(path=str(path.relative_to(ROOT)),sha256=actual,rows=len(rows)))
 if not seen.all() or not (v>=0).all() or not ((buy>=0)&(buy<=v)).all():raise ValueError('Missing/invalid volume')
 p['quote_volume']=v;p['taker_buy_quote']=buy;p['trade_count']=trades
 p['last_realized_funding']=pd.DataFrame(observed_funding).ffill().fillna(0).to_numpy()
 return p,dict(input_cache_sha256=digest,hourly_volume_archives=receipts,zero_volume_hours_by_symbol=np.sum(v==0,axis=0).tolist(),zero_volume_policy='No synthetic volume; imbalance zero at no-trade hour; warmup-only event. Actual zero funding observations supersede old rates.')

def definitions(p):
 o,h,l,c=[p['quote'][:,:,k] for k in range(4)];a=np.maximum(p['atr'],c*.00001)
 prev=shift(c);r=c/prev-1;r6=c/shift(c,6)-1;r24=c/shift(c,24)-1;r72=c/shift(c,72)-1;r168=c/shift(c,168)-1
 vol=roll(r,24,'std');v=p['quote_volume'];rv=v/shift(roll(v,24));flow=np.divide(2*p['taker_buy_quote']-v,v,out=np.zeros_like(v),where=v>0)
 f4=roll(flow,4);f12=roll(flow,12);f24=roll(flow,24)
 e12,e24,e48,e96,e168=[ema(c,n) for n in (12,24,48,96,168)]
 trend=sgn(e24-e96);slow=sgn(e48-e168);body=(c-o)/a;span=(h-l)/a
 finish=(c-l)/np.maximum(h-l,c*.000001);wicklo=(np.minimum(c,o)-l)/a;wickhi=(h-np.maximum(c,o))/a
 hi12,hi24,hi72,hi168=[shift(roll(h,n,'max')) for n in (12,24,72,168)]
 lo12,lo24,lo72,lo168=[shift(roll(l,n,'min')) for n in (12,24,72,168)]
 m24=roll(c,24);sd24=roll(c,24,'std');z=(c-m24)/sd24
 vw24=roll(c*v,24,'sum')/roll(v,24,'sum');vw72=roll(c*v,72,'sum')/roll(v,72,'sum')
 gain=pd.DataFrame(np.maximum(c-prev,0)).ewm(alpha=1/14,adjust=False,min_periods=14).mean().to_numpy()
 loss=pd.DataFrame(np.maximum(prev-c,0)).ewm(alpha=1/14,adjust=False,min_periods=14).mean().to_numpy()
 rsi=100-100/(1+gain/np.maximum(loss,1e-12))
 eff=np.abs(c-shift(c,24))/roll(np.abs(c-prev),24,'sum')
 signrun=roll(sgn(r),6,'sum');vwapz=(c-vw24)/a
 fund=p['last_realized_funding']
 fmean=roll(fund,168);fstd=roll(fund,168,'std');fz=(fund-fmean)/np.maximum(fstd,1e-6)
 basis=(c-p['mark'][:,:,3])/p['mark'][:,:,3];bz=(basis-roll(basis,168))/np.maximum(roll(basis,168,'std'),1e-6)
 rank24=pd.DataFrame(r24).rank(axis=1,pct=True).to_numpy();rank168=pd.DataFrame(r168).rank(axis=1,pct=True).to_numpy()
 rankrisk=pd.DataFrame(r72/vol).rank(axis=1,pct=True).to_numpy()
 btc=np.repeat(r[:,0:1],c.shape[1],axis=1)
 beta=(roll(r*btc,120)-roll(r,120)*roll(btc,120))/(roll(btc*btc,120)-roll(btc,120)**2)
 beta=np.clip(beta,.2,3);resid=r24-beta*r24[:,0:1];residz=(resid-roll(resid,168))/np.maximum(roll(resid,168,'std'),1e-6)
 residualrank=pd.DataFrame(resid).rank(axis=1,pct=True).to_numpy()
 breadth=(trend>0).mean(axis=1)[:,None];breadthdown=(trend<0).mean(axis=1)[:,None]
 dispersion=np.std(r24,axis=1)[:,None];dispbase=roll(dispersion,168)
 clock=p['clock'];hours=((clock//H)%24)[:,None];weekdays=((clock//DAY+3)%7)[:,None]
 higherlow=l>shift(l);lowerhigh=h<shift(h)
 annvol=roll(r,168,'std');volmed=roll(annvol,168)
 prior_range=hi24-lo24;short_range=hi12-lo12
 logdiff=np.log(c)-np.log(prev);vr=roll(logdiff,6,'sum')**2/np.maximum(6*roll(logdiff*logdiff,6,'sum'),1e-12)
 ac=(roll(r*shift(r),48)-roll(r,48)*roll(shift(r),48))/np.maximum(roll(r*r,48)-roll(r,48)**2,1e-12)
 entries=[]
 def add(name,family,long,short,description,stop=1.5,reward=2,hold=48,cooldown=12,score=None):
  side=np.where(long&~short,1,np.where(short&~long,-1,0)).astype(np.int8)
  valid=np.isfinite(a)&(a>0)&(clock[:,None]>=START-H)&(clock[:,None]<END-H)
  side=np.where(valid,side,0).astype(np.int8)
  ident=f'A{len(entries)+1:03d}'
  entries.append(dict(id=ident,name=name,family=family,kind='entry_hypothesis',description=description,
   stop_atr=stop,reward_r=reward,hold_hours=hold,cooldown_hours=cooldown,
   side=side,score=np.abs(body) if score is None else np.nan_to_num(np.abs(score),nan=0,posinf=0,neginf=0)))

 # Five hypotheses in each family differ in trigger/information, not thresholds alone.
 F='time_series_direction'
 add('persistent_signed_returns',F,(signrun>=4)&cross_up(c,e24)&(slow>0),(signrun<=-4)&cross_down(c,e24)&(slow<0),'Six-hour directional persistence and reclaim of the 24-hour exponential mean; 168-hour trend agrees.',2,3,96,24)
 add('slope_acceleration',F,cross_up(e24-shift(e24,12),shift(e24-shift(e24,12),12))&(r72>0)&(body>.2),cross_down(e24-shift(e24,12),shift(e24-shift(e24,12),12))&(r72<0)&(body<-.2),'A new acceleration of the 24-hour mean in the direction of the 72-hour return.',2,3,96,24)
 add('efficient_path_resume',F,(eff>.35)&(trend>0)&(shift(body)<0)&(c>shift(h)),(eff>.35)&(trend<0)&(shift(body)>0)&(c<shift(l)),'High directional path efficiency followed by a one-bar counter-move and reversal through that bar.',1.8,3,72,18)
 add('weekly_sign_change',F,cross_up(r168)&(r24>0)&(flow>0),cross_down(r168)&(r24<0)&(flow<0),'Weekly return changes sign with daily and aggressor-flow agreement.',2,4,168,48)
 add('slow_trend_first_reclaim',F,cross_up(c,e168)&(e168>shift(e168,24))&(rv>1),cross_down(c,e168)&(e168<shift(e168,24))&(rv>1),'Price reclaims its 168-hour mean while that mean slopes the same way and volume expands.',2,3,120,36)
 F='structural_breakout'
 add('weekly_channel_volume',F,(c>hi168)&(prev<=shift(hi168))&(rv>1.2),(c<lo168)&(prev>=shift(lo168))&(rv>1.2),'New seven-day extreme with expanded volume; longer horizon than prior four-hour Donchian.',2,4,168,36)
 add('failed_countermove_break',F,(trend>0)&(shift(body,2)>0)&(shift(body)<0)&(c>shift(h,2)),(trend<0)&(shift(body,2)<0)&(shift(body)>0)&(c<shift(l,2)),'Trend resumes through an impulse high/low after a failed one-bar counter-move.',1.5,2.5,48,12)
 inside=(h<shift(h))&(l>shift(l))
 add('inside_range_release',F,shift(inside).astype(bool)&(c>shift(h,2))&(body>.3),shift(inside).astype(bool)&(c<shift(l,2))&(body<-.3),'Inside-hour compression releases through the mother bar.',1.5,2.5,48,12)
 add('channel_break_retest',F,(shift(c)>shift(hi24))&(l<=shift(hi24)+.1*a)&(c>shift(hi24))&(body>0),(shift(c)<shift(lo24))&(h>=shift(lo24)-.1*a)&(c<shift(lo24))&(body<0),'Previous-hour daily-channel breakout retests the old boundary and closes outside.',1.5,3,72,24)
 add('volume_weighted_channel',F,cross_up(c,vw72+2*a)&(f12>0),cross_down(c,vw72-2*a)&(f12<0),'Escape a three-day volume-weighted value band with sustained aggressor agreement.',2,3,96,24)
 F='failed_auction_reversal'
 add('daily_extreme_sweep',F,(l<lo24)&(c>lo24+.2*a)&(finish>.7),(h>hi24)&(c<hi24-.2*a)&(finish<.3),'Intrahour daily-range break rejected back inside; closes near the opposite edge.',1.5,2,36,18)
 add('two_bar_false_break',F,(shift(c)<shift(lo24))&(c>shift(lo24))&(c>shift(h)),(shift(c)>shift(hi24))&(c<shift(hi24))&(c<shift(l)),'A completed breakout is reversed through the entire breakout candle one hour later.',1.8,2,36,18)
 add('climactic_wick',F,(wicklo>1.2)&(rv>2)&(finish>.75)&(r6<0),(wickhi>1.2)&(rv>2)&(finish<.25)&(r6>0),'High-volume extreme rejection after a six-hour move.',1.8,2,24,18)
 add('equal_extreme_rejection',F,(np.abs(l-shift(lo24))<.2*a)&(wicklo>.6)&(c>shift(h)),(np.abs(h-shift(hi24))<.2*a)&(wickhi>.6)&(c<shift(l)),'Retest of an established daily extreme fails and breaks the prior candle.',1.5,2,36,24)
 add('trend_failure_reversal',F,(slow<0)&cross_up(c,e24)&(r24<0)&(f4>0),(slow>0)&cross_down(c,e24)&(r24>0)&(f4<0),'Countertrend mean reclaim with near-term aggressor confirmation after a daily move.',1.5,2,24,24)
 F='statistical_value_reversion'
 add('zscore_reentry',F,cross_up(z,-2)&(trend>=0),cross_down(z,2)&(trend<=0),'Return from a two-standard-deviation price excursion toward the daily mean; avoids opposing the slow mean.',1.5,1.5,24,18)
 add('rsi_recovery_divergence',F,cross_up(rsi,30)&(l>=shift(lo24))&(flow>0),cross_down(rsi,70)&(h<=shift(hi24))&(flow<0),'RSI14 leaves its extreme without a new daily price extreme and with flow confirmation.',1.5,2,36,18)
 add('distance_from_weekly_value',F,cross_up((c-vw72)/a,-3)&(body>0),cross_down((c-vw72)/a,3)&(body<0),'Extreme deviation from three-day traded value contracts for the first time.',2,2,48,24)
 add('anti_persistence_turn',F,(ac<-.1)&(shift(body)<-.8)&(body>.3),(ac<-.1)&(shift(body)>.8)&(body<-.3),'Return-reversal environment plus a large previous move and opposite current body.',1.5,1.5,18,12)
 add('median_value_reclaim',F,cross_up(c,roll(c,48,'median'))&(r24<0)&(flow>0),cross_down(c,roll(c,48,'median'))&(r24>0)&(flow<0),'Price crosses the two-day median against its daily return with buyer/seller confirmation.',1.8,2,36,24)
 F='volatility_state_transition'
 compression=(short_range/a<3.8)&(annvol<volmed)
 add('low_volatility_release',F,shift(compression).astype(bool)&(c>hi12)&(body>.5),shift(compression).astype(bool)&(c<lo12)&(body<-.5),'Low realized volatility and a narrow twelve-hour range break into expansion.',1.8,3,72,24)
 add('range_contraction_expansion',F,(shift(span)<.5)&(span>1.5)&(c>hi12)&(finish>.8),(shift(span)<.5)&(span>1.5)&(c<lo12)&(finish<.2),'An unusually small completed hour immediately expands through a local boundary.',1.8,2.5,48,18)
 add('volatility_shock_continuation',F,(span>2.5)&(finish>.9)&(flow>.1)&(slow>0),(span>2.5)&(finish<.1)&(flow<-.1)&(slow<0),'Large directional volatility shock closes at its edge with slow-trend and flow agreement.',2.2,3,72,24)
 add('volatility_shock_repair',F,(shift(span)>2.5)&(shift(body)<-1)&(body>.4)&(c>shift(c)+.5*a),(shift(span)>2.5)&(shift(body)>1)&(body<-.4)&(c<shift(c)-.5*a),'Opposite follow-up hour repairs a large prior volatility shock.',2,2,24,24)
 negvar=roll(np.minimum(r,0)**2,24);posvar=roll(np.maximum(r,0)**2,24)
 add('downside_volatility_exhaustion',F,cross_up(posvar,negvar)&(r24<0)&(c>e12),cross_down(posvar,negvar)&(r24>0)&(c<e12),'Realized directional variance switches away from the side of the daily move.',1.8,2,48,24)
 F='aggressor_flow_state'
 add('accumulated_flow_turn',F,cross_up(f12,.04)&(c>e24),cross_down(f12,-.04)&(c<e24),'Twelve-hour executed aggressor pressure crosses a directional boundary and price agrees.',1.5,2,24,18)
 add('flow_absorption_reversal',F,(flow<-.15)&(body>.3)&(finish>.75),(flow>.15)&(body<-.3)&(finish<.25),'Strong opposing market-order flow fails to move price and a directional body forms; absorption proxy only.',1.5,1.5,18,12)
 add('flow_exhaustion_turn',F,(shift(f4)<-.12)&cross_up(flow)&(c>shift(h)),(shift(f4)>.12)&cross_down(flow)&(c<shift(l)),'Accumulated pressure exhausts, current flow flips and price reverses through the prior range.',1.5,2,24,18)
 add('flow_price_divergence',F,(r6<0)&(f4>.08)&(body>0)&(l>=shift(lo12)),(r6>0)&(f4<-.08)&(body<0)&(h<=shift(hi12)),'Aggressor imbalance opposes a six-hour price move while extremes stop progressing.',1.5,2,24,18)
 add('flow_supported_break',F,(c>hi24)&(f4>.08)&(f24>0)&(rv>1),(c<lo24)&(f4<-.08)&(f24<0)&(rv>1),'New daily price extreme confirmed by both short and long aggregated flow.',1.8,3,72,24)
 F='volume_and_traded_value'
 add('vwap_reclaim_volume',F,cross_up(c,vw24)&(rv>1.5)&(flow>0),cross_down(c,vw24)&(rv>1.5)&(flow<0),'Daily traded-value reclaim on expanded volume and matching aggressor pressure.',1.5,2,36,18)
 add('vwap_exhaustion',F,cross_up(vwapz,-2.5)&(rv>1.2)&(wicklo>.4),cross_down(vwapz,2.5)&(rv>1.2)&(wickhi>.4),'A large distance from daily traded value reverses with rejection and volume.',1.8,2,36,24)
 add('quiet_pullback_loud_resume',F,(trend>0)&(shift(rv)<.65)&(shift(body)<0)&(rv>1.4)&(c>shift(h)),(trend<0)&(shift(rv)<.65)&(shift(body)>0)&(rv>1.4)&(c<shift(l)),'Low-volume countertrend hour is overtaken by a high-volume continuation.',1.5,3,72,18)
 add('volume_climax_opposite_close',F,(rv>3)&(r24<0)&(body>.5)&(finish>.8),(rv>3)&(r24>0)&(body<-.5)&(finish<.2),'Extreme volume prints an opposite-direction body after a daily move.',2,2,36,24)
 obv=roll(sgn(r)*v,24,'sum');obvbase=roll(np.abs(sgn(r)*v),24,'sum')
 add('signed_volume_breakout',F,cross_up(obv/obvbase,.3)&(c>e24),cross_down(obv/obvbase,-.3)&(c<e24),'Signed-volume accumulation shifts materially and price is on the same side of its mean.',1.8,2.5,48,24)
 F='lagged_funding_crowding'
 add('negative_funding_price_repair',F,(fund<-.0001)&cross_up(c,e24),np.zeros_like(c,dtype=bool),'Historic negative funding combined with upward value repair; directional carry/crowding hypothesis, not hedged arbitrage.',2,3,96,36)
 add('positive_funding_price_break',F,np.zeros_like(c,dtype=bool),(fund>.0002)&cross_down(c,e24),'Historic expensive long funding combined with downside value break; directional crowded-long unwind.',2,3,96,36)
 add('funding_sign_transition',F,cross_up(fund)&(trend>0)&(r24>0),cross_down(fund)&(trend<0)&(r24<0),'Last realized funding changes sign with daily price and slow trend agreement; no future funding used.',2,3,96,36)
 add('funding_extreme_reversal',F,(fz<-2)&(c>shift(h))&(body>0),(fz>2)&(c<shift(l))&(body<0),'Funding-rate extreme plus a confirmed opposite price turn.',2,2.5,72,36)
 add('uncrowded_momentum',F,(r24>0)&cross_up(c,hi12)&(fund<=0),(r24<0)&cross_down(c,lo12)&(fund>=0),'Local breakout in daily-return direction while realized funding is favorable to the position.',1.8,3,72,24)
 F='trade_mark_dislocation'
 add('discount_convergence',F,cross_up(bz,-2)&(body>0),np.zeros_like(c,dtype=bool),'Trade-price discount to contemporaneous mark begins to close while trade price rises; not spot basis.',1.5,1.5,18,18)
 add('premium_convergence',F,np.zeros_like(c,dtype=bool),cross_down(bz,2)&(body<0),'Trade-price premium to mark begins to close while trade price falls; not a cash-and-carry position.',1.5,1.5,18,18)
 add('dislocation_absorbed_trend',F,(shift(bz)<-1.5)&(bz>-.5)&(trend>0)&(c>shift(h)),(shift(bz)>1.5)&(bz<.5)&(trend<0)&(c<shift(l)),'A mark dislocation clears in the slow-trend direction and price breaks the prior hour.',1.8,2,36,24)
 add('dislocation_crowding_reversal',F,(bz<-2)&(flow<-.1)&(finish>.75),(bz>2)&(flow>.1)&(finish<.25),'Price/mark dislocation with crowded aggressor flow but rejection against that flow.',1.8,2,24,24)
 add('dislocation_trend_innovation',F,cross_up(bz,1)&(c>hi24)&(fund<=.0001),cross_down(bz,-1)&(c<lo24)&(fund>=-.0001),'New price-mark innovation accompanies a daily breakout without costly historic funding.',1.8,2.5,48,24)
 F='cross_sectional_relative_strength'
 add('weekly_leader_rotation',F,(rank168>=.9)&(shift(rank168)<.9)&(r168>0),(rank168<=.1)&(shift(rank168)>.1)&(r168<0),'Entry when a coin newly enters the strongest/weakest weekly relative-return group.',2,4,168,48,score=r168)
 add('risk_adjusted_leaders',F,(rankrisk>=.9)&(shift(rankrisk)<.9)&(trend>0),(rankrisk<=.1)&(shift(rankrisk)>.1)&(trend<0),'New top/bottom three-day return per realized volatility, aligned with trend.',2,3,120,36,score=r72/vol)
 add('rank_acceleration',F,(rank24-shift(rank24,6)>.5)&(r24>0)&(c>hi12),(rank24-shift(rank24,6)<-.5)&(r24<0)&(c<lo12),'Rapid relative-rank improvement/deterioration followed by a local price breakout.',1.8,3,72,24,score=rank24-shift(rank24,6))
 add('beta_residual_leaders',F,(residualrank>=.9)&(shift(residualrank)<.9)&(resid>0),(residualrank<=.1)&(shift(residualrank)>.1)&(resid<0),'New daily-return leader/laggard after removing trailing estimated BTC beta.',2,3,96,36,score=resid)
 add('liquid_quality_momentum',F,(rank168>.7)&(rv>1.5)&(eff>.3)&cross_up(c,hi24),(rank168<.3)&(rv>1.5)&(eff>.3)&cross_down(c,lo24),'Relative strength, volume, path efficiency and a daily breakout jointly select participation.',1.8,3,96,24,score=r168)
 F='cross_sectional_relative_value'
 add('daily_loser_repair',F,(rank24<=.2)&cross_up(body)&(flow>0),(rank24>=.9)&cross_down(body)&(flow<0),'Worst/best daily relative performers print a directional reversal with flow.',1.8,2,36,24,score=-r24)
 add('beta_residual_reentry',F,cross_up(residz,-2)&(body>0),cross_down(residz,2)&(body<0),'BTC-beta-adjusted relative price excursion begins to mean revert.',1.8,2,48,24,score=-residz)
 add('rank_recovery_turn',F,(shift(rank24)<=.1)&(rank24>=.3)&(body>0),(shift(rank24)>=.9)&(rank24<=.7)&(body<0),'A former cross-sectional extreme rapidly leaves the extreme rank.',1.8,2,36,24)
 add('dispersion_loser_reversal',F,(dispersion>1.5*dispbase)&(rank24<=.2)&(c>shift(h)),(dispersion>1.5*dispbase)&(rank24>=.9)&(c<shift(l)),'High cross-sectional dispersion plus a confirmed turn in a relative outlier.',2,2.5,48,24,score=-r24)
 add('marketwide_exhaustion',F,(breadthdown>=.8)&(rank24<=.2)&(wicklo>.7),(breadth>=.8)&(rank24>=.9)&(wickhi>.7),'Broadly synchronized market move rejected by its most extended members.',2,2,36,24)
 F='cross_asset_information_diffusion'
 btc6=r6[:,0:1];eth6=r6[:,1:2];core6=np.median(r6[:,:3],axis=1)[:,None]
 add('btc_price_lead',F,(btc6>.025)&(r6>0)&(r6<btc6*.5)&cross_up(c,e12),(btc6<-.025)&(r6<0)&(r6>btc6*.5)&cross_down(c,e12),'BTC six-hour price impulse with lagging same-direction peer reclaim; no quarter-hour flow rule reused.',1.8,2.5,48,24)
 add('eth_price_lead',F,(eth6>.025)&(r6>0)&(r6<eth6*.5)&(c>shift(h)),(eth6<-.025)&(r6<0)&(r6>eth6*.5)&(c<shift(l)),'ETH leads a same-direction laggard which breaks its previous hour.',1.8,2.5,48,24)
 add('core_consensus_diffusion',F,(core6>.02)&(r6<core6*.5)&(trend>0)&cross_up(flow),(core6<-.02)&(r6>core6*.5)&(trend<0)&cross_down(flow),'Median BTC/ETH/SOL move leads a lagging coin as its aggressor flow turns.',1.8,2.5,48,24)
 add('leader_flow_follower_price',F,(f12[:,0:1]>.08)&(f12[:,1:2]>.08)&cross_up(c,e24)&(r24<r24[:,0:1]),(f12[:,0:1]<-.08)&(f12[:,1:2]<-.08)&cross_down(c,e24)&(r24>r24[:,0:1]),'BTC and ETH twelve-hour aggressor agreement precedes a laggard value reclaim.',1.8,2.5,48,24)
 add('relative_trend_decoupling',F,(r24[:,0:1]<0)&(resid>0)&(c>hi24)&(flow>0),(r24[:,0:1]>0)&(resid<0)&(c<lo24)&(flow<0),'Coin breaks away from the adverse BTC direction with positive residual strength and flow.',2,3,72,24,score=resid)
 F='market_breadth_and_dispersion'
 add('breadth_thrust',F,cross_up(np.broadcast_to(breadth,c.shape),.7)&(c>e24)&(r6>0),cross_up(np.broadcast_to(breadthdown,c.shape),.7)&(c<e24)&(r6<0),'Market-wide trend participation newly exceeds seventy percent.',2,3,96,36)
 add('breadth_unwind',F,cross_down(np.broadcast_to(breadthdown,c.shape),.7)&(c>shift(h)),cross_down(np.broadcast_to(breadth,c.shape),.7)&(c<shift(l)),'An extreme directional market loses participation and individual price confirms reversal.',1.8,2,48,24)
 add('breadth_confirmed_local_break',F,(breadth>=.7)&(c>hi24)&(rv>1),(breadthdown>=.7)&(c<lo24)&(rv>1),'Daily breakout with broad cross-asset directional confirmation.',1.8,3,72,24)
 add('dispersion_expansion_leader',F,cross_up(np.broadcast_to(dispersion/dispbase,c.shape),1.5)&(rank24>.8)&(r24>0),cross_up(np.broadcast_to(dispersion/dispbase,c.shape),1.5)&(rank24<.2)&(r24<0),'Dispersion regime expands; select relative leaders in their own direction.',2,3,96,36,score=r24)
 coremask=np.arange(c.shape[1])[None,:]<2
 add('defensive_core_trend',F,coremask&(dispersion>dispbase)&cross_up(c,e24)&(slow>0),coremask&(dispersion>dispbase)&cross_down(c,e24)&(slow<0),'Trade only BTC/ETH trend repair when broad dispersion suggests fragmented altcoin risk.',2,3,96,24)
 F='clock_defined_range_auctions'
 # Session boundaries are fixed UTC observations, not fitted best hours.
 def session(lo,hi):return (hours>=lo)&(hours<hi)
 add('asia_range_europe_release',F,session(7,10)&(c>hi12)&(flow>0),session(7,10)&(c<lo12)&(flow<0),'First European hours release the preceding twelve-hour range with flow confirmation.',1.8,2.5,24,24)
 add('europe_range_us_release',F,session(13,16)&(c>hi12)&(rv>1),session(13,16)&(c<lo12)&(rv>1),'US overlap hours break the preceding twelve-hour range on expanded volume.',1.8,2.5,24,24)
 add('overnight_failed_range',F,session(0,4)&(l<lo12)&(c>lo12+.3*a),session(0,4)&(h>hi12)&(c<hi12-.3*a),'UTC overnight rejection of the previous twelve-hour range.',1.5,1.5,12,24)
 add('weekend_range_reopening',F,(weekdays==0)&session(0,12)&(c>hi72)&(flow>0),(weekdays==0)&session(0,12)&(c<lo72)&(flow<0),'Monday break of the prior three-day range with aggressor agreement.',2,3,72,72)
 add('post_settlement_pressure',F,(hours%8==1)&(flow>.12)&(body>.4)&(fund<=.0001),(hours%8==1)&(flow<-.12)&(body<-.4)&(fund>=-.0001),'One-hour-after-common-funding-time pressure persists; paid-rate history only, actual variable events still charged.',1.5,2,18,8)
 F='price_path_geometry'
 add('impulse_pause_resume',F,(shift(body,2)>1)&(np.abs(shift(body))<.2)&(c>shift(h,2)),(shift(body,2)<-1)&(np.abs(shift(body))<.2)&(c<shift(l,2)),'Large impulse, small-body pause, then clearance of the impulse extreme.',1.8,3,72,24)
 add('three_bar_exhaustion',F,(shift(body,2)<-.5)&(shift(body)<0)&(body>.5)&(c>shift(h)),(shift(body,2)>.5)&(shift(body)>0)&(body<-.5)&(c<shift(l)),'Two directional bars reverse through the previous range on the third.',1.5,2,24,18)
 add('staircase_trend',F,(roll(higherlow.astype(float),4,'sum')==4)&(c>hi12)&(flow>0),(roll(lowerhigh.astype(float),4,'sum')==4)&(c<lo12)&(flow<0),'Four rising lows/falling highs culminate in local breakout and flow agreement.',1.8,3,72,24)
 add('engulfing_after_compression',F,(shift(span)<.7)&(l<shift(l))&(c>shift(h))&(finish>.8),(shift(span)<.7)&(h>shift(h))&(c<shift(l))&(finish<.2),'Compressed previous hour is engulfed and closes directionally.',1.5,2,24,18)
 add('multi_bar_opposite_repair',F,(roll((body<0).astype(float),5,'sum')==4)&(body>.5)&(flow>0),(roll((body>0).astype(float),5,'sum')==4)&(body<-.5)&(flow<0),'Four of five directional bodies are interrupted by a large opposite body with flow.',1.8,2,36,24)
 F='return_process_regime'
 cusum=roll(r/np.maximum(vol,1e-6),12,'sum')
 add('standardized_return_change',F,cross_up(cusum,3)&(slow>0),cross_down(cusum,-3)&(slow<0),'Rolling standardized cumulative return enters a new directional state with the slow trend.',2,3,96,36)
 add('change_point_failure',F,(shift(cusum)>3)&(cusum<1)&(c<shift(l)),(shift(cusum)<-3)&(cusum>-1)&(c>shift(h)),'Failed standardized positive/negative return burst; contrarian side is explicitly selected below.',1.8,2,36,24)
 # Correct contrarian direction, preserving the descriptive predicate pair.
 entries[-1]['side']*=-1
 add('variance_ratio_trend',F,(vr>.5)&(ac>.1)&cross_up(c,hi12),(vr>.5)&(ac>.1)&cross_down(c,lo12),'Directional six-hour variance ratio and positive return autocorrelation accompany a breakout.',1.8,3,72,24)
 add('autocorrelation_regime_flip',F,cross_up(ac)&(r24>0)&(c>e24),cross_up(ac)&(r24<0)&(c<e24),'Return autocorrelation moves from reversal toward continuation in the daily-return direction.',2,3,72,36)
 add('downside_cluster_repair',F,(roll((r< -vol).astype(float),12,'sum')>=3)&cross_up(c,e12),(roll((r>vol).astype(float),12,'sum')>=3)&cross_down(c,e12),'A cluster of standardized downside/upside shocks finally reclaims the fast value mean.',2,2.5,48,24)
 assert len(entries)==80,len(entries)

 # Twenty prespecified ways to combine genuinely different inputs. These are
 # counted as portfolio selection architectures, not new economic families.
 groups={f:[x for x in entries if x['family']==f] for f in dict.fromkeys(x['family'] for x in entries)}
 combos=[
  ('trend_and_flow',('time_series_direction','aggressor_flow_state'),'agree'),
  ('breakout_and_volume',('structural_breakout','volume_and_traded_value'),'agree'),
  ('reversal_and_relative_value',('failed_auction_reversal','cross_sectional_relative_value'),'agree'),
  ('value_and_funding',('statistical_value_reversion','lagged_funding_crowding'),'union'),
  ('leader_and_breadth',('cross_asset_information_diffusion','market_breadth_and_dispersion'),'agree'),
  ('volatility_breakout_router',('volatility_state_transition','structural_breakout'),'union'),
  ('trend_or_range_router',('time_series_direction','statistical_value_reversion'),'regime'),
  ('flow_or_auction_router',('aggressor_flow_state','failed_auction_reversal'),'regime'),
  ('relative_strength_or_value_router',('cross_sectional_relative_strength','cross_sectional_relative_value'),'regime'),
  ('three_source_direction_vote',('time_series_direction','aggressor_flow_state','market_breadth_and_dispersion'),'vote'),
  ('three_source_reversal_vote',('failed_auction_reversal','statistical_value_reversion','trade_mark_dislocation'),'vote'),
  ('funding_flow_price_vote',('lagged_funding_crowding','aggressor_flow_state','price_path_geometry'),'vote'),
  ('core_defensive_diversification',('time_series_direction','statistical_value_reversion','aggressor_flow_state'),'core'),
  ('relative_leader_diversification',('structural_breakout','price_path_geometry','cross_asset_information_diffusion'),'rank'),
  ('low_cost_wide_stop_selector',('structural_breakout','time_series_direction','market_breadth_and_dispersion'),'wide'),
  ('clock_event_diversification',('clock_defined_range_auctions','lagged_funding_crowding','return_process_regime'),'union'),
  ('unanimous_multi_source',('time_series_direction','volume_and_traded_value','cross_sectional_relative_strength'),'unanimous'),
  ('contrarian_confirmation',('failed_auction_reversal','volume_and_traded_value','cross_sectional_relative_value'),'vote'),
  ('dislocation_repair_router',('trade_mark_dislocation','lagged_funding_crowding','statistical_value_reversion'),'union'),
  ('all_family_conflict_abstention',tuple(groups),'conflict'),
 ]
 for name,families,architecture in combos:
  votes=[]
  for f in families:
   raw=sum(x['side'].astype(int) for x in groups[f]);votes.append(sgn(raw))
  total=sum(votes);positive=sum(x>0 for x in votes);negative=sum(x<0 for x in votes)
  if architecture=='agree':side=np.where((positive==2)&(negative==0),1,np.where((negative==2)&(positive==0),-1,0))
  elif architecture in ('vote','unanimous'):
   threshold=len(votes) if architecture=='unanimous' else 2
   side=np.where((positive>=threshold)&(negative==0),1,np.where((negative>=threshold)&(positive==0),-1,0))
  elif architecture=='regime':side=np.where(eff>.25,votes[0],votes[1])
  elif architecture=='conflict':side=np.where((positive>=2)&(negative==0),1,np.where((negative>=2)&(positive==0),-1,0))
  else:side=np.where((positive>0)&(negative==0),1,np.where((negative>0)&(positive==0),-1,0))
  if architecture=='core':side=np.where(coremask,side,0)
  if architecture=='rank':side=np.where(((side>0)&(rank24>=.7))|((side<0)&(rank24<=.3)),side,0)
  if architecture=='wide':side=np.where(a/c>=.006,side,0)
  ident=f'A{len(entries)+1:03d}'
  entries.append(dict(id=ident,name=name,family='multi_family_arbitration',kind='selection_architecture',description=f"{architecture} of completed-bar family votes: {', '.join(families)}; conflicts abstain unless an explicit regime router selects the eligible family.",
   source_families=list(families),architecture=architecture,stop_atr=1.8,reward_r=2.5,hold_hours=48,cooldown_hours=12,
   side=side.astype(np.int8),score=np.abs(total)+np.nan_to_num(np.abs(body))))
 assert len(entries)==100
 return entries

def materialize(p,definitions):
 offers={};catalog=[];seen={}
 for d in definitions:
  side=d['side'];score=d['score'];out={};last=np.full(side.shape[1],-100000)
  for j in range(len(p['clock'])-1):
   choices=[]
   for s in np.flatnonzero(side[j]):
    if j-last[s]<d['cooldown_hours']:continue
    distance=max(d['stop_atr']*p['atr'][j,s],.003*p['quote'][j,s,3])
    if not np.isfinite(distance) or distance<=0:continue
    choices.append((float(score[j,s]),int(s),int(side[j,s]),float(distance)))
   # Fixed same-hour capacity prioritization is known before the fill.
   for _,s,direction,distance in sorted(choices,key=lambda x:(-x[0],x[1]))[:3]:
    out.setdefault(j+1,[]).append((s,direction,distance,True,d['id']));last[s]=j
  packed=json.dumps(out,separators=(',',':')).encode();digest=hashlib.sha256(packed).hexdigest()
  if digest in seen:raise ValueError(f'Duplicate exact offer stream {d["id"]}/{seen[digest]}')
  seen[digest]=d['id'];offers[d['id']]=out
  row={k:v for k,v in d.items() if k not in ('side','score')}
  row.update(offers=sum(map(len,out.values())),signal_sha256=digest,exit=f"R{d['reward_r']}_H{d['hold_hours']}")
  catalog.append(row)
 return offers,catalog

def main():
 OUT.mkdir(parents=True,exist_ok=True);CACHE.mkdir(parents=True,exist_ok=True)
 p,receipt=load();offers,items=materialize(p,definitions(p))
 result=dict(schema='crypto-execution-breadth-catalogue/v1',new_entry_hypotheses=80,economic_information_families=16,selection_architectures=20,complete_approaches=100,independent_edges_claimed=False,source_commit='08c9309450bddd31dd582912a119e26ed41294c4',first=START,split=SPLIT,end_exclusive=END,items=items)
 raw=(json.dumps(result,indent=2)+'\n').encode();(OUT/'catalogue.json').write_bytes(raw)
 receipt['catalogue_sha256']=hashlib.sha256(raw).hexdigest();receipt['catalogue_code_sha256']=hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
 (OUT/'input-receipts.json').write_text(json.dumps(receipt,indent=2)+'\n')
 (CACHE/'pack.pkl').write_bytes(pickle.dumps(p,protocol=5));(CACHE/'offers.pkl').write_bytes(pickle.dumps(offers,protocol=5))
 print('CATALOGUE_FROZEN',len(items),dict(Counter(x['kind'] for x in items)),receipt['catalogue_sha256'],flush=True)
 print('OFFER_RANGE',min(x['offers'] for x in items),max(x['offers'] for x in items),sum(x['offers'] for x in items),flush=True)

if __name__=='__main__':main()
