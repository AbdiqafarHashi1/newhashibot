"""Mode-specific account evaluation of the frozen breadth catalogue.

Reuses the prior audited stop-first/funding/marked-equity execution kernel but
adds source risk profiles, current Bright objectives and complete attribution.
Hourly risk bounds and venue proxies do not establish broker runtime parity.
"""
from pathlib import Path
import sys,json,pickle,hashlib,gzip,csv,math,argparse
from concurrent.futures import ProcessPoolExecutor,as_completed
from multiprocessing import get_context
from collections import Counter,defaultdict
from statistics import median
from datetime import datetime,timezone
from catalogue import ROOT,OUT,CACHE,START,SPLIT,END,H,DAY
sys.path.insert(0,str(ROOT/'scripts/research/crypto-performance-20261212'))
import account_replay as kernel

original_exit_terms=kernel.exit_terms
def terms(policy,engine):
 if policy.startswith('R'):
  r,h=policy[1:].split('_H');return float(r),int(h)
 return original_exit_terms(policy,engine)
kernel.exit_terms=terms

PROFILES={
 'PERSONAL_STANDARD':dict(kind='personal',risk=.01,slots=2,peak=.18,daily=.04,open=.06,target_monthly=5,leverage=10),
 'PERSONAL_SMART_GROWTH':dict(kind='personal',risk=.015,slots=2,peak=.14,daily=.06,open=.07,target_monthly=None,leverage=10),
 'PERSONAL_GROWTH_2PCT':dict(kind='personal',risk=.02,slots=2,peak=.40,daily=.08,open=.08,target_monthly=30,leverage=10),
 'PERSONAL_AGGRESSIVE':dict(kind='personal',risk=.05,slots=2,peak=.60,daily=.15,open=.15,target_monthly=30,leverage=10),
 'PERSONAL_TURBO_ENVELOPE':dict(kind='personal',risk=.005,slots=2,peak=.10,daily=.02,open=.01,target_monthly=30,leverage=3,hourly_alternative_not_native_turbo=True),
 'CFT_EVAL':dict(kind='evaluation',risk=(.0165,.0145),sprint=(.022,.0195),slots=2,static=.085,daily=.038,provider_static=.10,provider_daily=.05,targets=(.08,.05),minimum_days=0),
 'HYRO_EVAL':dict(kind='evaluation',risk=(.0165,.0145),sprint=(.022,.0195),slots=2,static=.085,daily=.038,provider_static=.10,provider_daily=.05,targets=(.10,.05),minimum_days=4,profit_day_cap=.4),
 'BRIGHT_EVAL':dict(kind='evaluation',risk=(.0134,.012),sprint=(.0172,.0153),slots=2,static=.068,daily=.031,provider_static=.08,provider_daily=.04,targets=(.08,.05),minimum_profitable_days=3,qualifying_profit=.005),
 'BREAKOUT_MANUAL_EVAL':dict(kind='evaluation',risk=(.008,),sprint=(.008,),slots=1,static=.05,daily=.021,provider_static=.06,provider_daily=.03,targets=(.10,),minimum_days=0,legacy_terms_unverified=True),
 'CFT_FUNDED':dict(kind='funded',risk=.0055,slots=2,static=.085,daily=.038,provider_static=.10,provider_daily=.05,target=.05,throttle=.0036,reduced=.0025),
 'HYRO_FUNDED':dict(kind='funded',risk=.0055,slots=2,static=.085,daily=.038,provider_static=.10,provider_daily=.05,target=.05,throttle=.036,reduced=.0025,hyro_margin=True),
 'BRIGHT_FUNDED':dict(kind='funded',risk=.0045,slots=2,static=.068,daily=.031,provider_static=.08,provider_daily=.04,target=.05,throttle=.036,reduced=.0025,news_feed_missing=True),
 'BREAKOUT_MANUAL_FUNDED':dict(kind='funded',risk=.004,slots=1,static=.05,daily=.021,provider_static=.06,provider_daily=.03,target=.05,throttle=.022,reduced=.002,legacy_terms_unverified=True),
 'HYRO_INSTANT':dict(kind='funded',risk=.0035,slots=2,static=.045,daily=.025,provider_static=.05,provider_daily=.03,target=.03,throttle=.036,reduced=.0025,hyro_margin=True),
}
# CFT source throttle is 3.6%, not 0.36%.
PROFILES['CFT_FUNDED']['throttle']=.036
PACK=None;OFFERS=None;CONFIGS=None

class BreadthAccount(kernel.Account):
 def __init__(self,pack,offers,config,label,start,end,**kw):
  self.label=label;self.profile=PROFILES[label];self.reduced=False
  mode='PERSONAL' if self.profile['kind']=='personal' else 'INSTANT' if label=='HYRO_INSTANT' else label
  super().__init__(pack,offers,config,mode,start,end,slots=self.profile['slots'],**kw)
  self.leverage=self.profile.get('leverage',5)
  self.maximum_profile_open=self.profile.get('open',1)
  self.actual_policy=dict(self.profile)

 def policy_floor(self):
  p=self.profile
  if p['kind']=='personal':return max(kernel.INITIAL*(1-p['peak']),self.peak*(1-p['peak']))
  return kernel.INITIAL*(1-p['static'])

 def observe(self,value,at,*,update_peak=True):
  if update_peak:self.peak=max(self.peak,value)
  self.last_equity=value;self.min_equity=min(self.min_equity,value)
  self.drawdown=max(self.drawdown,(self.peak-value)/self.peak)
  if value<=self.policy_floor()+1e-8:
   self.failed='PERSONAL_PEAK_GUARD' if self.profile['kind']=='personal' else 'INTERNAL_STATIC_GUARD';self.failure_at=at
  if value<=self.day_floor+1e-8:self.pause=True;self.stats['daily_guard_observations']+=1
  if self.profile['kind']!='personal':
   provider=max(kernel.INITIAL*(1-self.profile['provider_static']),self.day_open-kernel.INITIAL*self.profile['provider_daily'])
   if value<=provider+1e-8:self.failed='PROVIDER_DRAWDOWN_PROXY';self.failure_at=at

 def risk_rate(self,equity):
  p=self.profile
  if p['kind']=='evaluation':return p['sprint'][self.phase] if equity>=kernel.INITIAL*1.02 else p['risk'][self.phase]
  rate=p['risk']
  if p['kind']=='funded':
   self.reduced=(equity<=kernel.INITIAL*(1-(.01 if 'BREAKOUT' in self.label else .016))) if self.reduced else equity<kernel.INITIAL*(1-p['throttle'])
   return p['reduced'] if self.reduced else rate
  if self.positions:rate*=.5
  remaining=max(0.,equity*self.maximum_profile_open-sum(x.risk for x in self.positions.values()))
  return min(rate,remaining/equity) if equity>0 else 0.

 def enter(self,item,i,at):
  # Reuse per-account CFT no-opposite-direction/24h constraint where applicable.
  oldmode=self.mode
  if self.label=='CFT_FUNDED':self.mode='FUNDED'
  if self.profile.get('hyro_margin') and self.label!='HYRO_INSTANT':
   gross=sum(float(self.pack['mark'][i,k,0])*p.quantity for k,p in self.positions.items())
   s=item[0];opening=float(self.pack['quote'][i,s,0]);fill=opening*(1+item[1]*self.slip)
   cap=min(2*kernel.INITIAL,.25*kernel.INITIAL*self.leverage)*.9
   # Let the existing Instant sizing branch enforce the same funded margin
   # envelope; objective and provider guards remain subclass-controlled.
   self.mode='INSTANT'
  super().enter(item,i,at)
  self.mode=oldmode

 def step(self,i):
  at=int(self.pack['clock'][i])
  if at//DAY!=self.day:
   self.day=at//DAY;self.pause=False
   equity=self.equity(i)
   self.day_open=equity if self.label.startswith('HYRO') else max(equity,self.balance) if self.label.startswith('BRIGHT') else self.balance
   basis=self.day_open if self.profile['kind']=='personal' else kernel.INITIAL
   self.day_floor=self.day_open-basis*self.profile['daily']
  super().step(i)

 def objective(self,i,field,at):
  if self.failed or self.profile['kind']=='personal':return
  p=self.profile;evaluation=p['kind']=='evaluation'
  target=p['targets'][self.phase] if evaluation else p['target']
  if self.liquidation(i,field)<kernel.INITIAL*(1+target)-1e-8:return
  if self.label=='HYRO_EVAL':
   cap=p['profit_day_cap']*kernel.INITIAL*target
   credited=sum(min(x,cap) if x>0 else x for x in self.provider_daily.values())
   if credited<kernel.INITIAL*target-1e-8 or len(self.qualifying_days)<p['minimum_days']:return
  if self.label=='BRIGHT_EVAL':
   days=sum(x>=p['qualifying_profit']*kernel.INITIAL-1e-8 for day,x in self.provider_daily.items() if day<at//DAY)
   if days<p['minimum_profitable_days']:return
  self.flatten(i,field,at,'MODE_OBJECTIVE')
  if self.balance<kernel.INITIAL*(1+target)-1e-8:return
  if self.label=='HYRO_EVAL' and sum(min(x,cap) if x>0 else x for x in self.provider_daily.values())<kernel.INITIAL*target-1e-8:return
  if evaluation:
   self.phases.append(dict(phase=self.phase+1,at=at,days=(at-self.phase_start)/DAY,balance=self.balance,qualifying_days=len(self.qualifying_days)))
   if self.phase==len(p['targets'])-1:self.completed=True;return
   self.phase+=1;self.balance=kernel.INITIAL;self.peak=kernel.INITIAL;self.daily.clear();self.provider_daily.clear();self.entry_days.clear();self.qualifying_days.clear()
   self.ready=(at//DAY+1)*DAY;self.phase_start=self.ready;self.day=-1;return
  if self.label=='HYRO_INSTANT':self.eligible=len(self.qualifying_days)>=3
  elif self.label=='CFT_FUNDED':self.eligible=len(self.entry_days)>=15 or at-self.cycle_start>=30*DAY
  elif self.label=='BRIGHT_FUNDED':self.eligible=at-self.cycle_start>=14*DAY
  else:self.eligible=False # Further provider review/rules are not fabricated.
  self.cycles.append(dict(at=at,days=(at-self.cycle_start)/DAY,net=self.balance-kernel.INITIAL,qualified_days=len(self.qualifying_days),provider_numeric_conditions=self.eligible,actual_payout_approved=False))
  self.completed=True

 def run(self):
  m=super().run();duration=(self.end-self.start)/DAY
  m['profile']=self.label;m['policy']=self.actual_policy
  if self.profile['kind']=='evaluation' and self.completed and self.phases:m['days_to_complete']=(self.phases[-1]['at']-self.start)/DAY
  # Cash stays flat after a guard locks an account. Every requested calendar
  # day remains in return, monthly and rolling-window denominators.
  if self.profile['kind']=='personal':
   daily={int(at):float(value) for at,value in self.equity_path}
   points=[];last=kernel.INITIAL
   for at in range((self.start//DAY+1)*DAY,self.end+1,DAY):
    if at in daily:last=daily[at]
    elif self.failed:last=self.balance
    points.append((at,last))
   if points:points[-1]=(points[-1][0],self.balance)
   monthvalues={}
   for at,value in points:monthvalues[datetime.fromtimestamp(at-1,timezone.utc).strftime('%Y-%m')]=value
   previous=kernel.INITIAL;monthly=[]
   for month,value in monthvalues.items():monthly.append(dict(month=month,return_pct=(value/previous-1)*100));previous=value
   eq=[v for _,v in points];windows=[(eq[j+89]/(eq[j-1] if j else kernel.INITIAL)-1)*100 for j in range(max(0,len(eq)-89))]
   m.update(months=monthly,monthly_30pct_count=sum(x['return_pct']>=30 for x in monthly),monthly_arithmetic_mean_pct=sum(x['return_pct'] for x in monthly)/len(monthly) if monthly else 0,monthly_median_pct=median(x['return_pct'] for x in monthly) if monthly else 0,
    geometric_30d_pct=100*((max(self.balance,0)/kernel.INITIAL)**(30/duration)-1),rolling_90d_windows=len(windows),rolling_90d_doubled_count=sum(x>=100 for x in windows),rolling_90d_median_pct=median(windows) if windows else None,
    rolling_90d_min_pct=min(windows) if windows else None,rolling_90d_max_pct=max(windows) if windows else None)
   if self.keep_ledger:m['daily_equity']=points
  return m

def starts_for(label,start,end):
 p=PROFILES[label]
 if p['kind']=='personal':return [(start,end)]
 span=180*DAY if p['kind']=='evaluation' else 90*DAY
 if p['kind']=='evaluation':return [(at,at+span) for at in range(start,end-span+1,7*DAY)]
 return [(at,at+span) for year in (2025,2026) for month in range(1,13) for at in [int(datetime(year,month,1,tzinfo=timezone.utc).timestamp())] if start<=at and at+span<=end]

def evaluate(job):
 ident,label,cost,period=job;c=CONFIGS[ident];start,end=(START,SPLIT) if period=='development' else (SPLIT,END)
 cases=[BreadthAccount(PACK,OFFERS[ident],c,label,a,b,cost=cost).run() for a,b in starts_for(label,start,end)]
 m=cases[0] if PROFILES[label]['kind']=='personal' else kernel.summarize_cohorts(cases)
 if PROFILES[label]['kind']!='personal':
  n=len(cases);m.update(by_32_days=sum(x['days_to_complete'] is not None and x['days_to_complete']<=32 for x in cases),mean_return_pct=sum(x['return_pct'] for x in cases)/n if n else 0,
   success_rate_wilson95=wilson(m['completed'],n),objective_within30_rate_pct=100*m['by_day']['30']/n if n else 0)
 return dict(approach=ident,name=c['name'],family=c['family'],kind=c['kind'],profile=label,cost=cost,period=period,metrics=m,**({'cohorts':cases} if PROFILES[label]['kind']!='personal' else {}))

def wilson(k,n):
 if not n:return [0,1]
 z=1.95996398454;p=k/n;den=1+z*z/n;mid=(p+z*z/(2*n))/den;half=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/den
 return [mid-half,mid+half]

def target_status(row):
 m=row['metrics'];p=PROFILES[row['profile']]
 if p['kind']=='personal':
  goal=p['target_monthly'];monthly=None if goal is None else m['geometric_30d_pct']>=goal
  doubling=m['rolling_90d_median_pct'] is not None and m['rolling_90d_median_pct']>=100
  return dict(monthly_goal_pct=goal,monthly_goal_reached=monthly,median_90day_doubling_reached=doubling,cadence_2to3=m['trades_per_calendar_day']>=2 and m['trades_per_calendar_day']<=3,
   complete_goal=monthly is True and not m['failure'] and (doubling if goal==30 else True))
 rate=m['complete_rate_pct'];early=m['objective_within30_rate_pct']
 return dict(complete_goal=rate>=70 and early>50,objective_completion_rate_pct=rate,within30_rate_pct=early,within32_rate_pct=100*m['by_32_days']/max(1,m['starts']),actual_payout_approved=False)

def score(row):
 m=row['metrics'];p=PROFILES[row['profile']]
 if p['kind']=='personal':
  viable=not m['failure'] and m['return_pct']>0
  target=p['target_monthly']
  if target is None:return (viable,m['geometric_30d_pct']/max(1,m['drawdown_pct']),m['geometric_30d_pct'],-m['drawdown_pct'])
  gap=max(0,target-m['geometric_30d_pct'])/target
  if target==30:gap+=max(0,100-(m['rolling_90d_median_pct'] or 0))/100
  return (viable,-gap,m['geometric_30d_pct'],-m['drawdown_pct'])
 return (m['complete_rate_pct']>=70,m['complete_rate_pct'],m['objective_within30_rate_pct'],100*m['by_32_days']/max(1,m['starts']),-sum(m['failures'].values()),-m['worst_drawdown_pct'])

def save(path,data):
 raw=(json.dumps(data,indent=2,allow_nan=False)+'\n').encode()
 if str(path).endswith('.gz'):raw=gzip.compress(raw,mtime=0)
 path.write_bytes(raw);return hashlib.sha256(raw).hexdigest()

def execute(period,workers,resume=True):
 checkpoint=CACHE/f'{period}-rows.json.gz';rows=json.loads(gzip.decompress(checkpoint.read_bytes())) if resume and checkpoint.exists() else []
 done={(r['approach'],r['profile'],r['cost'],r['period']) for r in rows}
 jobs=[(ident,label,cost,period) for ident in CONFIGS for label in PROFILES for cost in ('ordinary','adverse') if (ident,label,cost,period) not in done]
 with ProcessPoolExecutor(max_workers=workers,mp_context=get_context('fork')) as pool:
  futures={pool.submit(evaluate,j):j for j in jobs}
  for f in as_completed(futures):
   row=f.result();row['goal_status']=target_status(row);rows.append(row)
   if len(rows)%100==0 or len(rows)==len(jobs)+len(done):
    print(period,len(rows),'/',len(jobs)+len(done),flush=True);save(checkpoint,rows)
 rows.sort(key=lambda x:(x['profile'],x['approach'],x['cost']))
 save(OUT/f'{period}-all-accounts.json.gz',dict(schema='crypto-breadth-all-trials/v1',rows=rows))
 return rows

def nominate(rows):
 names={};details={}
 for label in PROFILES:
  eligible=[r for r in rows if r['profile']==label and r['cost']=='adverse' and r['approach'].startswith('A')]
  ranked=sorted(eligible,key=lambda r:(score(r),r['approach']),reverse=True)
  names[label]=[r['approach'] for r in ranked[:3]]
  details[label]=[dict(approach=r['approach'],name=r['name'],score=score(r),metrics=r['metrics'],goals=r['goal_status']) for r in ranked[:3]]
 data=dict(schema='crypto-breadth-locked-nominations/v1',selection_input='2025 development adverse-cost accounts only; reused historical data, not pristine holdout',names=names,details=details)
 path=OUT/'nominations-before-validation.json'
 if path.exists() and json.loads(path.read_text())!=data:raise ValueError('Frozen nomination differs')
 print('NOMINATIONS_FROZEN',save(path,data),names,flush=True)
 return names

def write_tables(rows):
 fields=['period','profile','cost','approach','name','family','kind','return_pct','geometric_30d_pct','monthly_arithmetic_mean_pct','monthly_median_pct','rolling_90d_median_pct','rolling_90d_doubled_count','drawdown_pct','trades_per_calendar_day','closed','win_rate_pct','net_profit_factor','failure','starts','completed','complete_rate_pct','objective_within30_rate_pct','by_32_days','passing_median_days','censored','worst_drawdown_pct','numeric_conditions_at_target','complete_goal']
 with (OUT/'all-trials.csv').open('w',newline='') as f:
  writer=csv.DictWriter(f,fieldnames=fields);writer.writeheader()
  for r in rows:
   value={**r,**r['metrics'],**r['goal_status']};writer.writerow({k:value.get(k) for k in fields})

def main():
 global PACK,OFFERS,CONFIGS
 parser=argparse.ArgumentParser();parser.add_argument('--workers',type=int,default=3);parser.add_argument('--development-only',action='store_true');args=parser.parse_args()
 PACK=pickle.loads((CACHE/'pack.pkl').read_bytes());OFFERS=pickle.loads((CACHE/'offers.pkl').read_bytes())
 cat=json.loads((OUT/'catalogue.json').read_text());CONFIGS={r['id']:r for r in cat['items']}
 # Explicit retained controls: same ten-asset and core-three assumptions. No
 # saved ledger is regenerated; only new profile-account simulations use it.
 for name,signals,exit in [('CONTROL_CELL47',PACK['control'],'CELL47_NATIVE'),('CONTROL_H4_CORE3',{i:[s for s in items if s[0]<3] for i,items in PACK['signals'][('H4_PULLBACK_HOURLY_PROXY',0)].items()},'H4_5R_768H')]:
  OFFERS[name]=signals;CONFIGS[name]=dict(id=name,name=name,family='retained_control',kind='retained_control',exit=exit)
 save(OUT/'account-profiles.json',dict(profiles=PROFILES,initial_balance=kernel.INITIAL,fee_each_side=.0006,slippage={'ordinary':.0005,'adverse':.001},proxy_limitations=['Hourly marks/stop-first excursions; native tick bid/ask and CFT00:05/BrightCET daily resets are not established.','Breakout is legacy manual source configuration; current commercial program not asserted.','Bright funded news blackout cannot be modeled without event feed.','Turbo-envelope results are hourly alternatives; not native5m/15mTurbo results.','Single-venue Binance price/funding is a proxy for Bybit and MT5 crypto products.']))
 development=execute('development',args.workers);selected=nominate(development)
 if args.development_only:write_tables(development);return
 validation=execute('validation',args.workers);write_tables(development+validation)
 summary={}
 for label,ids in selected.items():
  summary[label]=[r for r in validation if r['profile']==label and r['approach'] in ids and r['cost']=='adverse']
 save(OUT/'summary.json',dict(schema='crypto-breadth-summary/v1',nominations=selected,validation=summary,complete_goal_rows=[{k:r[k] for k in ('period','profile','cost','approach','goal_status')} for r in validation if r['goal_status']['complete_goal']],all_mode_cost_period_rows=len(development)+len(validation),full_account_replays=sum(len(r.get('cohorts',[])) or 1 for r in development+validation),new_complete_approaches=100,economic_information_families=16,entry_hypotheses=80,selection_architectures=20,independent_edges_claimed=False))
 print('ALL_COMPLETE',len(development)+len(validation),flush=True)

if __name__=='__main__':main()
