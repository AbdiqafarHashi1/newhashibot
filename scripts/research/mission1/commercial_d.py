"""Frozen risk-allocation diagnostic; retains entries/exits and never grants execution."""
import gzip,hashlib,json,math,statistics,sys
from collections import defaultdict,Counter
from datetime import datetime,timezone
from pathlib import Path
from crypto_development import DevelopmentAccount,ROOT
from qualification_b_screen import reject_holdout
OUT=ROOT/'docs/research/mission1-commercial-d-20261203'
PRIMARY='crypto.launch-trend-pullback-48-1.5-5';CONT='crypto.m1-swing-continuation-4h-v1'
PROFILES=json.loads((ROOT/'docs/research/mission1-20261202/crypto-development-protocol.json').read_text())['profiles']

def iso(at):return datetime.fromtimestamp(at/1000,timezone.utc).isoformat()
def month(at):return iso(at)[:7]
def policy_risk(profile,monthly,daily,dd,losses,weekend):
 """Research mirror verified against actual TS on each decision state, not full Brain parity."""
 if profile=='STANDARD':
  if daily<=-4 or dd>=18:return 0.
  r=.5 if dd>=5 or losses>=3 else 2 if monthly>=3 and losses<2 else 1
 else:
  p={'SMART_GROWTH':(1.5,6,14),'GROWTH_2PCT':(2,8,40)}[profile]
  if daily<=-p[1] or dd>=p[2]:return 0.
  r=p[0]
 return r*(.75 if weekend else 1)

def load(scope, symbols=('BTCUSDT','ETHUSDT','SOLUSDT')):
 raw=(ROOT/('.tmp/qualification-b-input.json' if scope=='HISTORY' else '.tmp/personal-crypto-input.json')).read_bytes();data=json.loads(raw)
 reject_holdout(data['start'],data['end'],json.loads((ROOT/'docs/research/mission1-20261202/qualification-b-protocol.json').read_text()))
 if scope=='HISTORY':signals=json.loads(gzip.decompress((ROOT/'docs/research/mission1-qualification-b-20261202/signals.json.gz').read_bytes()))['signals']
 else:signals=json.loads(gzip.decompress((ROOT/'docs/research/personal-edge-20261127/fresh-crypto-signals.json.gz').read_bytes()))['signals']+json.loads(gzip.decompress((ROOT/'docs/research/mission1-20261202/crypto-candidate-signals.json.gz').read_bytes()))['signals']
 if symbols is None:symbols=tuple(data['frames'])
 data['prices']={s:data['prices'][s] for s in symbols if s in data['prices']}
 data['funding']={s:data['funding'][s] for s in symbols if s in data['funding']}
 return data,[s for s in signals if s['strategy_id'] in [PRIMARY,CONT] and s['symbol'] in symbols],hashlib.sha256(raw).hexdigest()

class DiagnosticAccount(DevelopmentAccount):
 def __init__(self,*args,production=None,**kwargs):
  super().__init__(*args,**kwargs);self.production=production;self.nominal_risk=self.risk;self.max_daily=0.;self.min_equity=self.initial;self.peak_risk=0.;self.peak_notional=0.;self.longest_streak=0;self.loss_streak=0;self.month_start_balance=self.balance;self.balance_month=month(self.start);self.states=[];self.months=[];self.last_month=month(self.start);self.reused=None
 def exit(self,*args,**kwargs):
  n=len(self.decisions);super().exit(*args,**kwargs)
  if len(self.decisions)>n:
   d=self.decisions[-1];self.loss_streak=self.loss_streak+1 if d['net']<0 else 0;self.longest_streak=max(self.longest_streak,self.loss_streak)
 def step(self,at,ending,opening,signals,funding,marks):
  # Preserve inherited exits, protective locks and accounting; no entry generation.
  super().step(at,ending,opening,[],funding,marks)
  if month(at)!=self.balance_month:self.month_start_balance=self.balance;self.balance_month=month(at)
  for s in signals:
   if s['strategy_id'] not in self.ids:continue
   if self.production:
    eq=self.equity(marks);facts=dict(profile=self.production,monthly=100*(self.balance/self.month_start_balance-1),daily=100*(eq/self.day_equity-1),dd=100*(self.peak-eq)/self.peak,losses=self.loss_streak,weekend=datetime.fromtimestamp(at/1000,timezone.utc).weekday()>=5)
    r=policy_risk(**facts);facts['result']=r;self.states.append(facts)
    if r<=0:self.blocked['PRODUCTION_HOUSE_MONEY_HALT']+=1;continue
    self.risk=r*(.5 if self.positions else 1)
   super().step(at,{},opening,[s],{},marks)
   eq=self.equity(marks)
   if eq>0:
    self.peak_risk=max(self.peak_risk,100*sum(p['initial_risk'] for p in self.positions.values())/eq)
    self.peak_notional=max(self.peak_notional,sum(p['entry']*p['qty'] for p in self.positions.values())/eq)
  eq=self.equity(marks);self.min_equity=min(self.min_equity,eq);self.max_daily=max(self.max_daily,100*(self.day_equity-eq)/self.day_equity)
  if eq>0:
   self.peak_risk=max(self.peak_risk,100*sum(p['initial_risk'] for p in self.positions.values())/eq)
   self.peak_notional=max(self.peak_notional,sum(marks.get(sym,p['entry'])*p['qty'] for sym,p in self.positions.items())/eq)
  self.risk=self.nominal_risk
 def finish(self,marks):
  r=super().finish(marks);r.update(production_profile=self.production,profile=self.profile,limits=self.limits,worst_observed_daily_loss_pct=self.max_daily,minimum_sampled_equity=self.min_equity,max_losing_streak=self.longest_streak,peak_reserved_risk_pct=self.peak_risk,peak_notional_equity_multiple=self.peak_notional,adverse_ohlc_envelope_dd_pct=self.envelope_dd,peak_positions=self.peak_positions,liquidations=sum(v for k,v in self.events.items() if 'LIQUIDATION' in k),survival_scenario_only=self.min_equity>0 and not any('LIQUIDATION' in k for k in self.events),production_full_parity=False)
  return r

def fee_outcomes(net,days,months):
 n=math.ceil(days/30-1e-12)
 return {str(f):dict(calendar_net=net-f*months,strict30day_net=net-f*n,calendar_charges=months,strict30day_charges=n) for f in (29,50,100)}|{'intro50_then100':dict(calendar_net=net-50-100*(months-1),strict30day_net=net-50-100*(n-1)),'fees_withdrawn_from_collateral':False}

def run():
 protocol=json.loads((OUT/'protocol.json').read_text());results={};states=[];hashes={}
 for scope in ('HISTORY','NOVEMBER'):
  data,signals,h=load(scope);hashes[scope]=h;accounts=[]
  for lineup,ids in [('PRIMARY',[PRIMARY]),('SWING',[PRIMARY,CONT])]:
   for capital in protocol['capital']:
    for leverage in protocol['leverage']:
     for risk in protocol['risks']:
      for profile,limits in PROFILES.items():
       for stress in (False,True):accounts.append(DiagnosticAccount(lineup,ids,capital,risk,leverage,stress,data['specs'],data['start'],data['end'],limits=limits,profile=profile,timing='NEXT_OPEN'))
    for prod in ('STANDARD','SMART_GROWTH','GROWTH_2PCT'):
     p=protocol['production_limits'][prod]
     for stress in (False,True):accounts.append(DiagnosticAccount(lineup,ids,capital,0,10,stress,data['specs'],data['start'],data['end'],limits=p,production=prod,profile='PRODUCTION_POLICY_'+prod,timing='NEXT_OPEN'))
  opening=defaultdict(dict);ending=defaultdict(dict);funding=defaultdict(lambda:defaultdict(list));due=defaultdict(list)
  for sym,ps in data['prices'].items():
   for b in ps['rows']:opening[b['t']][sym]=b;ending[b['t']+900000][sym]=b
  for sym,fs in data['funding'].items():
   for f in fs:funding[int(f['fundingTime'])][sym].append(f)
  for s in signals:
   if s['at']<data['end']:due[s['at']].append(s)
  marks={};previous=month(data['start'])
  for at in sorted(set(opening)|set(ending)|set(funding)):
   if not data['start']<=at<=data['end']:continue
   for s,b in ending[at].items():marks[s]=b['c']
   for a in accounts:a.step(at,ending[at],{},[],funding[at],marks)
   if month(at)!=previous:
    for a in accounts:a.months.append(dict(month=previous,equity=a.equity(marks),complete_month=True))
    previous=month(at)
   for s,b in opening[at].items():marks[s]=b['o']
   ordered=sorted(due[at],key=lambda s:(-abs(s['target']-s['reference'])/abs(s['reference']-s['stop']),s['strategy_id'],s['symbol']))
   for a in accounts:a.step(at,{},opening[at],ordered,{},marks)
  for a in accounts:
   r=a.finish(marks);ms=a.months
   if not ms or ms[-1]['month']!=month(data['end']-1):ms.append(dict(month=month(data['end']-1),equity=a.balance,complete_month=False))
   ms[-1]['equity']=a.balance;last=a.initial
   for m in ms:m['return_pct']=100*(m['equity']/last-1);last=m['equity']
   assert math.isclose(a.initial*math.prod(1+m['return_pct']/100 for m in ms),a.balance,abs_tol=1e-6)
   days=(data['end']-data['start'])/86400000
   r.update(scope=scope,months=ms,decisions_per_calendar_day=len(a.decisions)/days,fees=fee_outcomes(a.balance-a.initial,days,len(ms)),side={side:dict(count=len(ds),net=sum(d['net'] for d in ds)) for side,ds in [(side,[d for d in a.decisions if (d['entry']>d['initial_stop'])==(side=='LONG')]) for side in ['LONG','SHORT']]})
   k=f'{scope}:{a.name}:{a.initial}:{a.profile}:{a.nominal_risk}:{a.leverage}:{a.stress}';results[k]=dict(summary=r,decisions=a.decisions,exit_fills=a.fills);states.extend(a.states)
  print(scope,len(accounts),'continuous accounts complete',flush=True)
 raw=dict(protocol=protocol,input_hashes=hashes,cases=results,source_hashes={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [Path(__file__),ROOT/'scripts/research/gold-turbo/crypto_personal_screen.py',ROOT/'scripts/research/mission1/crypto_development.py']})
 (OUT/'risk-receipts.json.gz').write_bytes(gzip.compress(json.dumps(raw,separators=(',',':'),allow_nan=False).encode(),mtime=0));raw['cases']={k:v['summary'] for k,v in results.items()};(OUT/'risk-summary.json').write_text(json.dumps(raw,indent=2,allow_nan=False)+'\n');(ROOT/'.tmp/commercial-d-policy-states.json').write_text(json.dumps(states,separators=(',',':')))
 print('Saved',len(results),'cases;',len(states),'production decision-policy states',flush=True)
if __name__=='__main__':run()
