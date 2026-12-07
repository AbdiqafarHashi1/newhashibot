"""Staged fixed commercial-edge comparisons. No downloads, optimization or promotion."""
import gzip,hashlib,json,math,statistics,sys
from collections import defaultdict
from datetime import datetime,timezone
from pathlib import Path
from crypto_development import DevelopmentAccount,ROOT
from qualification_b_screen import reject_holdout
OUT=ROOT/'docs/research/mission1-commercial-c-20261202'
PRIMARY='crypto.launch-trend-pullback-48-1.5-5';CONT='crypto.m1-swing-continuation-4h-v1';SWING=[PRIMARY,CONT]
PROFILES=json.loads((ROOT/'docs/research/mission1-20261202/crypto-development-protocol.json').read_text())['profiles']

def load(scope):
 path=ROOT/('.tmp/qualification-b-input.json' if scope=='HISTORY' else '.tmp/personal-crypto-input.json')
 raw=path.read_bytes();data=json.loads(raw);source_raw=(ROOT/f'.tmp/commercial-c-signals-{scope}.json').read_bytes();source=json.loads(source_raw)
 if source['input_sha256']!=hashlib.sha256(raw).hexdigest():raise ValueError('INPUT_SOURCE_CHANGED')
 symbols=source['symbols'];data['prices']={k:v for k,v in data['prices'].items() if k in symbols};data['funding']={k:v for k,v in data['funding'].items() if k in symbols}
 protocol=json.loads((ROOT/'docs/research/mission1-20261202/qualification-b-protocol.json').read_text());reject_holdout(data['start'],data['end'],protocol)
 if scope=='HISTORY':base=json.loads(gzip.decompress((ROOT/'docs/research/mission1-qualification-b-20261202/signals.json.gz').read_bytes()))['signals']
 else:
  old=json.loads(gzip.decompress((ROOT/'docs/research/personal-edge-20261127/fresh-crypto-signals.json.gz').read_bytes()))
  newer=json.loads(gzip.decompress((ROOT/'docs/research/mission1-20261202/crypto-candidate-signals.json.gz').read_bytes()))
  base=old['signals']+newer['signals']
 base=[s for s in base if s['strategy_id'] in SWING and s['symbol'] in symbols]
 return data,source,base

def key(scope,lineup,capital,profile,timing,stress):return f'{scope}:{lineup}:{capital}:{profile}:{timing}:{stress}'

def run(scope,jobs):
 data,source,base=load(scope);signals=base+source['signals'];accounts=[]
 for job in jobs:
  name,ids,capital,profile,timing,stress=job
  accounts.append(DevelopmentAccount(name,ids,capital,1,10,stress,data['specs'],data['start'],data['end'],profile=profile,timing=timing,limits=PROFILES[profile]))
 opening=defaultdict(dict);ending=defaultdict(dict);funding=defaultdict(lambda:defaultdict(list));scheduled=defaultdict(list)
 for symbol,p in data['prices'].items():
  width=300000 if p['timeframe']=='5m' else 900000
  for b in p['rows']:opening[b['t']][symbol]=b;ending[b['t']+width][symbol]=b
 for symbol,rows in data['funding'].items():
  for f in rows:funding[int(f['fundingTime'])][symbol].append(f)
 for s in signals:
  for timing,delay in [('NEXT_OPEN',0),('VIP_15MIN_DELAY',900000)]:
   if s['at']+delay<data['end']:scheduled[(s['at']+delay,timing)].append(s)
 marks={};snapshots={id(a):[] for a in accounts};month=datetime.fromtimestamp(data['start']/1000,timezone.utc).strftime('%Y-%m')
 for at in sorted(set(opening)|set(ending)|set(funding)):
  if not data['start']<=at<=data['end']:continue
  for symbol,b in ending[at].items():marks[symbol]=b['c']
  for a in accounts:a.step(at,ending[at],{},[],funding[at],marks)
  current=datetime.fromtimestamp(at/1000,timezone.utc).strftime('%Y-%m')
  if current!=month:
   for a in accounts:snapshots[id(a)].append(dict(month=month,equity=a.equity(marks),complete_month=True))
   month=current
  for symbol,b in opening[at].items():marks[symbol]=b['o']
  for a in accounts:
   candidates=sorted(scheduled[(at,a.timing)],key=lambda s:(-abs(s['target']-s['reference'])/abs(s['reference']-s['stop']),s['strategy_id'],s['symbol']))
   a.step(at,{},opening[at],candidates,{},marks)
 output={};days=(data['end']-data['start'])/86400000
 for a in accounts:
  r=a.finish(marks);months=snapshots[id(a)]
  if not months or months[-1]['month']!=datetime.fromtimestamp((data['end']-1)/1000,timezone.utc).strftime('%Y-%m'):months.append(dict(month=datetime.fromtimestamp((data['end']-1)/1000,timezone.utc).strftime('%Y-%m'),equity=a.balance,complete_month=False))
  months[-1]['equity']=a.balance;previous=a.initial
  for m in months:m['return_pct']=100*(m['equity']/previous-1);previous=m['equity']
  if not math.isclose(a.initial*math.prod(1+m['return_pct']/100 for m in months),a.balance,abs_tol=1e-6):raise ValueError('MONTHLY_CASH_LINK')
  if a.peak_positions>PROFILES[a.profile]['max_positions']:raise ValueError('POSITION_CAP')
  r.update(scope=scope,profile=a.profile,timing=a.timing,months=months,adverse_ohlc_envelope_dd_pct=a.envelope_dd,peak_positions=a.peak_positions,decisions_per_calendar_day=len(a.decisions)/days,active_entry_days=len({d['opened']//86400000 for d in a.decisions}),entry_day_pct=100*len({d['opened']//86400000 for d in a.decisions})/days,maximum_hold_minutes=max((d['holding_minutes'] for d in a.decisions),default=0))
  r['strategy_contributions']={id:dict(trades=len(ds),net_money=math.fsum(d['net'] for d in ds)) for id,ds in [(id,[d for d in a.decisions if d['strategy_id']==id]) for id in a.ids]}
  r['side_cash']={side:math.fsum(d['net'] for d in a.decisions if ('LONG' if d['entry']>d['initial_stop'] else 'SHORT')==side) for side in ('LONG','SHORT')}
  full=[m['return_pct'] for m in months if m['complete_month']];r['median_complete_month_pct']=statistics.median(full) if full else None;r['worst_complete_month_pct']=min(full) if full else None
  r['profitable_complete_month_pct']=100*sum(v>0 for v in full)/len(full) if full else None
  r['fee_sensitivities']=fees(a.balance-a.initial,len(months),days)
  output[key(scope,a.name,a.initial,a.profile,a.timing,a.stress)]={'summary':r,'decisions':a.decisions,'exit_fills':a.fills}
 return output

def fees(net,calendar_months,days):
 periods=math.ceil(days/30-1e-12)
 return dict(calendar_intro_then_regular_net=net-(50+100*(calendar_months-1)),calendar_all_regular_net=net-100*calendar_months,strict30day_intro_then_regular_net=net-(50+100*(periods-1)),strict30day_all_regular_net=net-100*periods,strict30day_charges=periods,collateral_withdrawal_modeled=False)

def historical_cache():
 source=json.loads(gzip.decompress((ROOT/'docs/research/mission1-qualification-b-20261202/receipts.json.gz').read_bytes()));out={}
 for r in source['results']:
  if r['lineup']!='PRIMARY_PLUS_CONTINUATION':continue
  r=dict(r);r.update(scope='HISTORY');r['fee_sensitivities']=fees(r['ending_balance']-r['capital'],3,92)
  k=key('HISTORY','SWING',500,r['profile'],r['timing'],r['stress']);receipt=source['receipts'][f"PRIMARY_PLUS_CONTINUATION:{r['profile']}:{r['timing']}:{r['stress']}"]
  out[k]={'summary':r,**receipt,'reused_from':'docs/research/mission1-qualification-b-20261202/receipts.json.gz'}
 return out

def save(name,cases,extra=None):
 payload={'protocol':json.loads((OUT/'protocol.json').read_text()),'cases':cases,'source_hashes':{str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [Path(__file__),ROOT/'supabase/functions/_shared/crypto-commercial-intraday.ts',ROOT/'scripts/research/gold-turbo/crypto_personal_screen.py']},**(extra or {})}
 (OUT/(name+'-receipts.json.gz')).write_bytes(gzip.compress(json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0))
 payload['cases']={k:v['summary'] for k,v in cases.items()};(OUT/(name+'-summary.json')).write_text(json.dumps(payload,indent=2,allow_nan=False)+'\n')

def screen():
 cases=historical_cache();_,source,_=load('HISTORY');ids=list(json.loads((OUT/'protocol.json').read_text())['hypotheses'])
 for scope in ('HISTORY','NOVEMBER'):
  jobs=[(id,[id],500,'AGGRESSIVE_RESEARCH','NEXT_OPEN',stress) for id in ids for stress in (False,True)]
  if scope=='NOVEMBER':jobs += [('SWING',SWING,500,'AGGRESSIVE_RESEARCH','NEXT_OPEN',stress) for stress in (False,True)]
  cases.update(run(scope,jobs))
 passed=[]
 for id in ids:
  base=cases[key('HISTORY',id,500,'AGGRESSIVE_RESEARCH','NEXT_OPEN',False)]['summary'];stress=cases[key('HISTORY',id,500,'AGGRESSIVE_RESEARCH','NEXT_OPEN',True)]['summary']
  eligible=base['return_pct']>0 and base['profit_factor'] is not None and base['profit_factor']>=1.2 and base['closed_decisions']>=20 and stress['profit_factor'] is not None and stress['profit_factor']>1
  if eligible:passed.append(id)
  print(id,'HISTORY',round(base['return_pct'],2),round(stress['return_pct'],2),base['closed_decisions'],base['profit_factor'],'PASS',eligible)
 save('screen',cases,{'stage1_passers':passed,'new_accounts':18,'reused_swing_accounts':8})

def combine():
 original=json.loads(gzip.decompress((OUT/'screen-receipts.json.gz').read_bytes()));cases=original['cases'];passed=original['stage1_passers'];new_cases={}
 for scope in ('HISTORY','NOVEMBER'):
  jobs=[]
  for name,ids in [('SWING',SWING)]+[('SWING_PLUS_'+id,SWING+[id]) for id in passed]:
   for capital in (100,500,1000,5000):
    for profile in PROFILES:
     for timing in ('NEXT_OPEN','VIP_15MIN_DELAY'):
      for stress in (False,True):
       k=key(scope,name,capital,profile,timing,stress)
       if k not in cases:jobs.append((name,ids,capital,profile,timing,stress))
  new_cases.update(run(scope,jobs))
 cases.update(new_cases);save('combined',cases,{'stage1_passers':passed,'new_accounts':len(new_cases),'reused_cases':len(cases)-len(new_cases)})
 print('New comparable capital/combination accounts',len(new_cases),'passers',passed)
 for value in new_cases.values():
  r=value['summary']
  if r['capital']==500 and not r['stress'] and r['timing']=='NEXT_OPEN':print(r['scope'],r['profile'],r['lineup'],round(r['return_pct'],2),r['closed_decisions'])

if __name__=='__main__':combine() if '--combine' in sys.argv else screen()
