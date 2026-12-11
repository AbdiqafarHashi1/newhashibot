"""Bounded development replay of common source offers, separate account policies.
Not provider parity: OHLC trade prices proxy marks; no spot substitution or real fills.
"""
import json,gzip,sys,hashlib,math,datetime as dt
from collections import defaultdict,Counter
from pathlib import Path
Q=900000;D=86400000
ROOT=Path(__file__).resolve().parents[3];DATA=ROOT/'docs/research/mission1-qualification-b-20261202/data'
source=json.load(open(sys.argv[1]));START,END=source['start'],source['end'];symbols=source.get('symbols',['BTCUSDT','ETHUSDT','SOLUSDT'])
prices={};fund=defaultdict(list);hashes=dict(source['hashes'])
for s in symbols:
 if 'marketData' in source:
  native=source['marketData'][s]; rows=native['rows']; funding_rows=native['funding']
  assert all(int(r[0])==START+i*Q and int(r[6])==START+(i+1)*Q-1 for i,r in enumerate(rows)), 'native clock gap'
 else:
  p=DATA/f'klines-{s}-15m-{START}-{END}.json.gz';raw=p.read_bytes();assert hashlib.sha256(raw).hexdigest()==hashes[p.name]
  rows=json.loads(gzip.decompress(raw))
  p=DATA/f'funding-{s}-rates-{START}-{END}.json.gz';raw=p.read_bytes();hashes[p.name]=hashlib.sha256(raw).hexdigest();funding_rows=json.loads(gzip.decompress(raw))
 prices[s]=[list(map(float,r[1:5])) for r in rows]
 assert all(all(math.isfinite(x) and x>0 for x in r) and r[1]>=max(r[0],r[3]) and r[2]<=min(r[0],r[3]) for r in prices[s]), 'invalid OHLC'
 for r in funding_rows:
  at=int(r['fundingTime']);rate=float(r['fundingRate']);mark=float(r['markPrice'])
  assert START<=at<END and math.isfinite(rate) and math.isfinite(mark) and mark>0 and r.get('symbol',s)==s, 'invalid funding'
  # Exchange settlement timestamps can be a few milliseconds after the boundary.
  # Attribute the charge to positions carried into that boundary; no future entry receives funding.
  assert at%Q<=1000,'unexpected funding timestamp'
  fund[at-at%Q].append((s,rate,mark))
assert all(len(v)==(END-START)//Q for v in prices.values())
by_time=defaultdict(list)
for o in source['offers']:by_time[o['at']].append(o)
P='PERSONAL_4H_PULLBACK';S='swing_continuation';E='CR-EMA-SCALP';O='ORB15_SOURCE'
lineups={'growth':[P], 'vip_swing':[P,S], 'vip_mixed':[P,S,E], 'orb':[O], 'vip_orb':[P,S,E,O], 'turbo':['TURBO_TREND_RECLAIM','TURBO_RANGE_SWEEP','TURBO_COMPRESSION_BREAK']}
iso=lambda at:dt.datetime.fromtimestamp(at/1000,dt.timezone.utc).isoformat()

def run(mode,lineup,start,end,fee,slip,account_target=False,universe=None,risk_scale=1.0,max_slots=2,personal=None):
 assert 0<risk_scale<=1 and max_slots in (1,2,3)
 assert personal is None or mode=='PERSONAL'
 if personal is not None:
  assert .01<=personal['risk']<=.03 and .04<=personal['aggregate']<=.06 and personal['aggregate']>=personal['risk'] and personal['reward'] in (2,3,5)
  assert personal['max_drawdown'] in (.20,.30) and max_slots in (2,3)
 else:assert max_slots in (1,2)
 universe=set(symbols if universe is None else universe)
 assert universe and universe<=set(symbols)
 initial=5000 if mode=='PERSONAL' else 25000;balance=peak=day_start=initial;cycle_start=initial;dd=0;daily_peak=0;day=None;stage=1;stage_dates=[];payouts=[];pos={};trades=[];counts=Counter();blocked=Counter();lock=False;day_lock=False;cycle_lock=False;month=None;monthly={};days=Counter();gross_fees=0;funding=0;terminal=None;first_pass=None
 daily,overall,slots=(.06,.20,2) if mode=='PERSONAL' else (.038,.085,2) if mode in ('EVALUATION','FUNDED') else (.03,.05,2)
 if personal is not None:overall,slots=personal['max_drawdown'],max_slots
 def equity(m):return balance+sum(x['side']*(m[s]-x['entry'])*x['qty'] for s,x in pos.items())
 def close(s,price,reason,at):
  nonlocal balance,gross_fees
  x=pos.pop(s);fill=price*(1-x['side']*slip);f=fee*fill*x['qty'];net=x['side']*(fill-x['entry'])*x['qty']-f
  balance+=net;gross_fees+=f;trades.append(dict(family=x['family'],symbol=s,net=net-x['fee']-x['funding'],at=at,opened=x['at'],reason=reason,stage=stage))
 def flatten(m,reason,at):
  for s in list(pos):close(s,m[s],reason,at)
 def guard(m,at):
  nonlocal peak,dd,day_lock,lock,daily_peak,terminal
  e=equity(m);peak=max(peak,e);dd=max(dd,1-e/peak);daily_peak=max(daily_peak,(day_start-e)/max(day_start,1));floor=(max(initial*(1-overall),peak*(1-overall)) if mode=='PERSONAL' else min(initial,max(initial*(1-overall),peak-initial*overall)) if mode=='INSTANT' else initial*(1-overall))
  if e<=floor:flatten(m,'TOTAL_GUARD',at);lock=True;terminal='TOTAL_GUARD';return
  if e<=day_start-(day_start if mode=='PERSONAL' else initial)*daily:flatten(m,'DAILY_GUARD',at);day_lock=True;blocked['daily_guard']+=1
 def estimated_flat_balance(m):
  return balance+sum(x['side']*(m[s]*(1-x['side']*slip)-x['entry'])*x['qty']-fee*m[s]*(1-x['side']*slip)*x['qty'] for s,x in pos.items())
 def next_stage(m,at):
  nonlocal balance,peak,day_start,stage,cycle_start,cycle_lock,lock,first_pass,terminal
  if mode=='EVALUATION' and not lock and (estimated_flat_balance(m) if account_target else balance)>=initial*(1+(.08 if stage==1 else .05)):
   flatten(m,'PHASE_TARGET',at)
   if balance>=initial*(1+(.08 if stage==1 else .05)):
    stage_dates.append(at)
    if stage==2:lock=True;first_pass=at;terminal='BOTH_PHASES';return
    stage=2;balance=peak=day_start=initial
  if mode in ('FUNDED','INSTANT') and not lock and not cycle_lock and (estimated_flat_balance(m) if account_target else balance)>=cycle_start*(1+(.05 if mode=='FUNDED' else .03)):
   flatten(m,'PAYOUT_TARGET',at)
   gain=balance-cycle_start
   if gain>=cycle_start*(.05 if mode=='FUNDED' else .03):
    payouts.append({'at':iso(at),'gross_eligible':gain,'illustrative_net_80pct':gain*.8});cycle_lock=True
 for i in range((start-START)//Q,(end-START)//Q):
  at=START+i*Q;op={s:prices[s][i][0] for s in symbols};cl={s:prices[s][i][3] for s in symbols};key=iso(at)[:10];mkey=key[:7]
  for s,rate,mark in fund.get(at,[]):
   if s in pos:
    x=pos[s];f=x['side']*x['qty']*rate*mark;x['funding']+=f;balance-=f;funding+=f
  if day!=key:day=key;day_start=equity(op);day_lock=False
  if month!=mkey:
   if month is not None:monthly[month]=equity(op)
   month=mkey
   # Model a 30-day/monthly cycle lock only. No fabricated provider payout/debit or automatic reset.
  guard(op,at);next_stage(op,at)
  if not(lock or day_lock or cycle_lock):
   rows=[o for o in by_time.get(at,[]) if o['family'] in lineup and o['symbol'] in universe]
   if personal is not None:
    rows=[dict(o,target=o['reference']+o['side']*personal['reward']*abs(o['reference']-o['stop'])) for o in rows]
   groups=defaultdict(list)
   for o in rows:groups[o['symbol']].append(o)
   ordered=[]
   for s,g in groups.items():
    if len({x['side'] for x in g})>1:blocked['opposing']+=len(g);continue
    ordered+=g
   def score(o):
    s=o['side'];e=op[o['symbol']]*(1+s*slip);loss=s*(e-o['stop']*(1-s*slip))+fee*(e+o['stop']);reward=s*(o['target']*(1-s*slip)-e)-fee*(e+o['target']);return reward/loss if loss>0 else -100
   for o in sorted(ordered,key=lambda o:(-score(o),o['id'])):
    s=o['symbol'];side=o['side'];ref=o['reference'];entry=op[s]*(1+side*slip);stop=o['stop'];target=o['target'];loss=side*(entry-stop*(1-side*slip))+fee*(entry+stop*(1-side*slip));rr=score(o)
    if s in pos or len(pos)>=min(slots,max_slots) or mode!='PERSONAL' and s not in ('BTCUSDT','ETHUSDT') and any(x not in ('BTCUSDT','ETHUSDT') for x in pos):blocked['occupancy']+=1;continue
    if abs(op[s]-ref)>.35*abs(ref-stop) or loss<=0 or rr<.35 or side*(target-entry)<=0:blocked['cost_or_entry']+=1;continue
    e=equity(op);used=sum(x['qty']*(max(0,x['side']*(op[k]-x['stop']*(1-x['side']*slip)))+fee*x['stop']) for k,x in pos.items());floor=(max(initial*(1-overall),peak*(1-overall)) if mode=='PERSONAL' else min(initial,max(initial*(1-overall),peak-initial*overall)) if mode=='INSTANT' else initial*(1-overall))
    risk=.02 if mode=='PERSONAL' and o['family'] in (P,S) else .005 if mode=='PERSONAL' else (.022 if stage==1 else .0195) if mode=='EVALUATION' and e>=1.02*initial else (.0165 if stage==1 else .0145) if mode=='EVALUATION' else .0055 if mode=='FUNDED' and e>=initial*.964 else .0025 if mode=='FUNDED' else .0035
    if personal is not None:risk=personal['risk']
    room=.9*min(e-floor,e-(day_start-(day_start if mode=='PERSONAL' else initial)*daily))-used;max_open=(personal['aggregate'] if personal is not None else .04 if mode in ('PERSONAL','EVALUATION') else .011 if mode=='FUNDED' else .007)*e-used
    if personal is not None:
     # Same-direction exposure is one risk budget; do not count correlated
     # positions as independent risk. Reserve all existing stops above.
     same=sum(x['qty']*(max(0,x['side']*(op[k]-x['stop']*(1-x['side']*slip)))+fee*x['stop']) for k,x in pos.items() if x['side']==side)
     max_open=min(max_open,min(personal['aggregate'],.045)*e-same)
    budget=min(e*risk*risk_scale,room,max_open);notional=sum(x['qty']*op[k] for k,x in pos.items());qty=min(budget/loss,(3*e-notional)/entry)
    if qty*entry<5 or qty<=0:blocked['headroom']+=1;continue
    f=entry*qty*fee;balance-=f;gross_fees+=f;pos[s]=dict(o,entry=entry,qty=qty,fee=f,funding=0);counts[o['family']]+=1;days[key]+=1
  for s,x in list(pos.items()):
   if s not in pos:continue
   o,h,l,c=prices[s][i];side=x['side'];stop=x['stop'];target=x['target']
   if at>=x['deadline']:close(s,o,'TIME',at)
   elif (l<=stop if side==1 else h>=stop):close(s,min(o,stop) if side==1 else max(o,stop),'STOP',at+Q)
   elif (h>=target if side==1 else l<=target):close(s,target,'TARGET',at+Q)
  # Worst remaining marked price across simultaneously surviving positions (conservative bound).
  worst={s:(prices[s][i][2] if pos.get(s,{}).get('side')==1 else prices[s][i][1]) for s in symbols};guard(worst,at+Q);guard(cl,at+Q);next_stage(cl,at+Q)
  if lock or cycle_lock:break
 # close on the last observed clock, never use later price for a locked account
 if pos:flatten(cl,'END_OF_WINDOW',at+Q)
 monthly[month]=balance
 wins=[t['net'] for t in trades if t['net']>0];losses=[t['net'] for t in trades if t['net']<0];previous=initial;monthly_returns={}
 for m,v in monthly.items():monthly_returns[m]=round(100*(v/previous-1),4);previous=v
 return {'mode':mode,'families':lineup,'start':iso(start),'end':iso(end),'fee_per_side':fee,'slippage_per_side':slip,'trades':len(trades),'entries_by_family':dict(counts),'active_days':len(days),'average_entries_per_calendar_day':sum(days.values())/((end-start)/D),'win_rate_pct':100*len(wins)/len(trades) if trades else None,'pf':sum(wins)/-sum(losses) if losses else None,'end_balance':balance,'net_return_pct':None if mode=='EVALUATION' else 100*(balance/initial-1),'worst_sampled_dd_pct':dd*100,'worst_daily_drawdown_pct':daily_peak*100,'stage1':iso(stage_dates[0]) if stage_dates else None,'full_pass':iso(first_pass) if first_pass else None,'days_to_pass':(first_pass-start)/D if first_pass else None,'payout_eligible_model':payouts,'terminal':terminal,'monthly_returns_pct':None if mode=='EVALUATION' else monthly_returns,'fees':gross_fees,'funding':funding,'blocked':dict(blocked)}

if __name__=='__main__':
 out=[]
 for name,families in lineups.items():
  for fee,slip in ((.0005,.0002),(.0005,.001)):
   for mode in ('PERSONAL','EVALUATION','FUNDED','INSTANT'):
    for start,end in ((START,END),(START,START+30*D),(START+31*D,START+61*D),(START+61*D,START+91*D)):
     out.append(dict(lineup=name,**run(mode,families,start,end,fee,slip)))
 # Continue each completed evaluation from its simulated flat funded-account transition.
 post_pass=[]
 for c in out:
  if c['mode']!='EVALUATION' or not c['full_pass']:continue
  at=int(dt.datetime.fromisoformat(c['full_pass']).timestamp()*1000);end=int(dt.datetime.fromisoformat(c['end']).timestamp()*1000)
  # Next candle avoids double-counting an entry at the transition boundary.
  start=at+Q
  if start<end:
   post_pass.append(dict(lineup=c['lineup'],evaluation_start=c['start'],evaluation_pass=c['full_pass'],**run('FUNDED',c['families'],start,end,c['fee_per_side'],c['slippage_per_side'])))
 print(json.dumps({'post_pass_funded':post_pass,'scope':'development_only_three_USDM_assets','source_hashes':hashes,'offer_counts':dict(Counter(o['family'] for o in source['offers'])),'limitations':'15m trade-price proxy for equity, modeled taker/slippage and archived funding, conservative stop-first OHLC. Provider permissions, native marks, quantity rounding, settlement, payout eligibility and full watchlist not reproduced; payout_eligible_model is an internal target lock only. Evaluation resets simulated phase balance; no payout debit simulated. No test on held-out dates.','results':out},indent=2))
