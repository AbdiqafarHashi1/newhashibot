"""Continuous three-month frozen comparison; real public OHLC/funding, not fills."""
import gzip,hashlib,json,math,statistics
from collections import defaultdict
from datetime import datetime,timezone
from pathlib import Path
from crypto_development import DevelopmentAccount,ROOT
OUT=ROOT/'docs/research/mission1-qualification-b-20261202'
PRIMARY='crypto.launch-trend-pullback-48-1.5-5';CONT='crypto.m1-swing-continuation-4h-v1';FUND='crypto.m1-funding-unwind-15m-v1'

def reject_holdout(start,end,protocol):
 stamp=lambda s:int(datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()*1000)
 for h in protocol['holdouts']:
  if start<stamp(h['end_exclusive']) and end>stamp(h['start']):raise ValueError('HOLDOUT_EMBARGO')

def main():
 raw=(ROOT/'.tmp/qualification-b-input.json').read_bytes();data=json.loads(raw)
 protocol=json.loads((ROOT/'docs/research/mission1-20261202/qualification-b-protocol.json').read_text());reject_holdout(data['start'],data['end'],protocol)
 srcraw=(ROOT/'.tmp/qualification-b-signals.json').read_bytes();source=json.loads(srcraw)
 if source['input_sha256']!=hashlib.sha256(raw).hexdigest():raise ValueError('INPUT_HASH_MISMATCH')
 profiles=json.loads((ROOT/'docs/research/mission1-20261202/crypto-development-protocol.json').read_text())['profiles']
 lineups={'PRIMARY':[PRIMARY],'PRIMARY_PLUS_CONTINUATION':[PRIMARY,CONT],'PRIMARY_PLUS_CONTINUATION_REGIME':[PRIMARY,CONT],'FUNDING_UNWIND':[FUND]}
 accounts=[DevelopmentAccount(name,ids,500,1,10,stress,data['specs'],data['start'],data['end'],profile=profile,timing=timing,limits=limits)
  for name,ids in lineups.items() for profile,limits in profiles.items() for timing in ('NEXT_OPEN','VIP_15MIN_DELAY') for stress in (False,True)]
 opening=defaultdict(dict);ending=defaultdict(dict);funding=defaultdict(lambda:defaultdict(list));signals=defaultdict(list)
 for symbol,p in data['prices'].items():
  for b in p['rows']:opening[b['t']][symbol]=b;ending[b['t']+900000][symbol]=b
 for symbol,rows in data['funding'].items():
  for f in rows:funding[int(f['fundingTime'])][symbol].append(f)
 for s in source['signals']:
  for timing,delay in [('NEXT_OPEN',0),('VIP_15MIN_DELAY',900000)]:
   if s['at']+delay<data['end']:signals[(s['at']+delay,timing)].append(s)
 marks={};snapshots={id(a):[] for a in accounts};previous_month=datetime.fromtimestamp(data['start']/1000,timezone.utc).strftime('%Y-%m')
 for at in sorted(set(opening)|set(ending)|set(funding)):
  if not data['start']<=at<=data['end']:continue
  for sym,b in ending[at].items():marks[sym]=b['c']
  # Finish old bars/protective exits and settle funding before admitting new orders.
  for a in accounts:a.step(at,ending[at],{},[],funding[at],marks)
  month=datetime.fromtimestamp(at/1000,timezone.utc).strftime('%Y-%m')
  if month!=previous_month:
   for a in accounts:snapshots[id(a)].append({'month':previous_month,'equity':a.equity(marks)})
   previous_month=month
  for sym,b in opening[at].items():marks[sym]=b['o']
  for a in accounts:
   candidates=[s for s in signals[(at,a.timing)] if a.name!='PRIMARY_PLUS_CONTINUATION_REGIME' or s['regime_allowed']]
   candidates.sort(key=lambda s:(-abs(s['target']-s['reference'])/abs(s['reference']-s['stop']),s['strategy_id'],s['symbol']))
   a.step(at,{},opening[at],candidates,{},marks)
 results=[];receipts={}
 for a in accounts:
  r=a.finish(marks);months=snapshots[id(a)]
  if len(months)!=3:raise ValueError('EXPECTED_THREE_COMPLETE_MONTHS')
  months[-1]['equity']=a.balance;previous=a.initial
  for m in months:m['return_pct']=100*(m['equity']/previous-1);previous=m['equity']
  if not math.isclose(math.prod(1+m['return_pct']/100 for m in months)*a.initial,a.balance,abs_tol=1e-7):raise ValueError('MONTHLY_COMPOUNDING_AUDIT')
  side={label:dict(trades=len(ds),net_money=math.fsum(d['net'] for d in ds),wins=sum(d['net']>0 for d in ds)) for label,ds in [(label,[d for d in a.decisions if ('LONG' if d['entry']>d['initial_stop'] else 'SHORT')==label]) for label in ('LONG','SHORT')]}
  r.update(profile=a.profile,timing=a.timing,months=months,median_month_pct=statistics.median(m['return_pct'] for m in months),profitable_month_pct=100*sum(m['return_pct']>0 for m in months)/3,worst_month_pct=min(m['return_pct'] for m in months),side=side,adverse_ohlc_envelope_dd_pct=a.envelope_dd,peak_positions=a.peak_positions,decisions_per_calendar_day=len(a.decisions)/92)
  r['active_entry_days']=len({d['opened']//86400000 for d in a.decisions});r['maximum_hold_minutes']=max((d['holding_minutes'] for d in a.decisions),default=0)
  if a.peak_positions>a.limits['max_positions']:raise ValueError('POSITION_CAP_AUDIT')
  results.append(r);receipts[f'{a.name}:{a.profile}:{a.timing}:{a.stress}']={'decisions':a.decisions,'exit_fills':a.fills}
 payload={'protocol':protocol,'input_sha256':hashlib.sha256(raw).hexdigest(),'signal_source_sha256':hashlib.sha256(srcraw).hexdigest(),'source_hashes':{str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [Path(__file__),ROOT/'supabase/functions/_shared/crypto-funding-unwind.ts',ROOT/'supabase/functions/_shared/mission1-crypto-candidates.ts',ROOT/'scripts/research/gold-turbo/crypto_personal_screen.py']},'results':results,'receipts':receipts,'month_boundary_convention':'After completed-native-bar exits and funding settlement, before new-boundary entries; final month includes terminal close fees','limitations':['Three selected symbols, not original ten-symbol universe; known historical periods, not final independent qualification.','Current volume/notional filters, approximate liquidation; no2025 broker fills/book/mark or measured bid/ask spread.','Independent research account is not production execution authority or account-management parity.','Monthly floating equity is continuous; sampled DD not verified intrabar maximum; adverse envelope combines nonsimultaneous extremes.','Subscriber15minute delay is a native-bar sensitivity, not measured Telegram delivery.']}
 OUT.mkdir(exist_ok=True);(OUT/'receipts.json.gz').write_bytes(gzip.compress(json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0));payload.pop('receipts');(OUT/'summary.json').write_text(json.dumps(payload,indent=2,allow_nan=False)+'\n')
 (OUT/'signals.json.gz').write_bytes(gzip.compress(srcraw,mtime=0));print('Audited',len(results),'continuous92day accounts and96 monthly links')
 for r in results:
  if not r['stress'] and r['timing']=='NEXT_OPEN':print(r['profile'],r['lineup'],round(r['return_pct'],2),[round(m['return_pct'],2) for m in r['months']],r['closed_decisions'],round(r['close_sampled_drawdown_pct'],2),r['side'])

if __name__=='__main__':main()
