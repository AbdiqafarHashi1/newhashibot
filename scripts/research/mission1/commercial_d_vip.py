"""Subscriber-guidance sensitivity; source allowlist actual, release/SQL/transport unverified."""
import gzip,hashlib,json,math,sys
from collections import defaultdict,Counter
from datetime import datetime,timezone
from commercial_d import ROOT,OUT,DiagnosticAccount,fee_outcomes,month,PRIMARY,CONT
from qualification_b_screen import reject_holdout

def source(scope):
 data=json.loads((ROOT/('.tmp/qualification-b-input.json' if scope=='HISTORY' else '.tmp/personal-crypto-input.json')).read_text())
 reject_holdout(data['start'],data['end'],json.loads((ROOT/'docs/research/mission1-20261202/qualification-b-protocol.json').read_text()))
 if scope=='HISTORY':ss=json.loads(gzip.decompress((ROOT/'docs/research/mission1-qualification-b-20261202/signals.json.gz').read_bytes()))['signals']
 else:ss=json.loads(gzip.decompress((ROOT/'docs/research/personal-edge-20261127/fresh-crypto-signals.json.gz').read_bytes()))['signals']
 allowed=json.loads((OUT/'policy-and-paper.json').read_text())['vip_config_ids'];ss=[s for s in ss if s['strategy_id'] in allowed]
 return data,ss

def run():
 cases={};policy=json.loads((OUT/'policy-and-paper.json').read_text());ledger=json.loads((ROOT/'src/data/saved-ledger-trades.json').read_text());lrows=ledger.get('trades',ledger.get('rows',[]));ledger_summary={}
 for id in sorted({r['strategy_id'] for r in lrows if r['market'].upper()=='CRYPTO'}):
  rows=sorted([r for r in lrows if r['strategy_id']==id],key=lambda r:r['exit_time']);vals=[r['realized_r'] for r in rows];loss=[v for v in vals if v<0];wins=[v for v in vals if v>0]
  ledger_summary[id]=dict(source='Existing admitted source ledger, not new entry/VIP qualification',trades=len(rows),net_R=sum(vals),win_rate_pct=100*len(wins)/len(vals),profit_factor=sum(wins)/-sum(loss) if loss else None,first_entry=min(r['entry_time'] for r in rows),last_exit=max(r['exit_time'] for r in rows),allowlisted=id in policy['vip_config_ids'])
 for scope in ('HISTORY','NOVEMBER'):
  data,ss=source(scope);ids=sorted({s['strategy_id'] for s in ss});jobs=[]
  for name,selected in [(id,[id]) for id in ids]+([('VIP_FOUR_SOURCE_COMBINATION',ids)] if len(ids)>1 else []):
   for delay in (0,15,30):
    for stress in (False,True):
     for capital in (100,500,1000,5000):
      a=DiagnosticAccount(name,selected,capital,1,10,stress,data['specs'],data['start'],data['end'],limits=dict(max_positions=3,correlated_open_risk_pct=3,daily_loss_pct=4,peak_loss_pct=18,entry_margin_pct=30),profile='SUBSCRIBER_1PCT',timing=f'DELAY_{delay}');a.delay=delay;jobs.append(a)
  opening=defaultdict(dict);ending=defaultdict(dict);funding=defaultdict(lambda:defaultdict(list));due=defaultdict(list);missed=Counter()
  for sym,ps in data['prices'].items():
   width=300000 if ps['timeframe']=='5m' else 900000
   for b in ps['rows']:opening[b['t']][sym]=b;ending[b['t']+width][sym]=b
  for sym,fs in data['funding'].items():
   for f in fs:funding[int(f['fundingTime'])][sym].append(f)
  for original in ss:
   s=dict(original);risk=abs(s['reference']-s['stop']);s['tp1']=s['reference']+s['side']*1.5*risk;s['partial_fraction']=.5
   for delay in (0,15,30):
    at=s['at']+delay*60000
    if at>=data['end']:continue
    # Target/checkpoint/stop already touched before subscriber could act => missed, never publishable entry.
    prior=[b for b in data['prices'][s['symbol']]['rows'] if s['at']<=b['t']<at]
    if any((b['l']<=s['stop'] or b['h']>=s['tp1']) if s['side']==1 else (b['h']>=s['stop'] or b['l']<=s['tp1']) for b in prior):missed[(s['strategy_id'],delay)]+=1;continue
    due[(at,delay)].append(s)
  marks={};previous=month(data['start'])
  for at in sorted(set(opening)|set(ending)|set(funding)):
   if not data['start']<=at<=data['end']:continue
   for sym,b in ending[at].items():marks[sym]=b['c']
   for a in jobs:a.step(at,ending[at],{},[],funding[at],marks)
   if month(at)!=previous:
    for a in jobs:a.months.append(dict(month=previous,equity=a.equity(marks),complete_month=True))
    previous=month(at)
   for sym,b in opening[at].items():marks[sym]=b['o']
   for a in jobs:
    candidates=sorted(due[(at,a.delay)],key=lambda s:(-abs(s['target']-s['reference'])/abs(s['reference']-s['stop']),s['strategy_id'],s['symbol']))
    a.step(at,{},opening[at],candidates,{},marks)
  for a in jobs:
   r=a.finish(marks);ms=a.months
   if not ms or ms[-1]['month']!=month(data['end']-1):ms.append(dict(month=month(data['end']-1),equity=a.balance,complete_month=False))
   ms[-1]['equity']=a.balance;last=a.initial
   for m in ms:m['return_pct']=100*(m['equity']/last-1);last=m['equity']
   days=(data['end']-data['start'])/86400000;rs=[d['net']/d['risk_money'] for d in a.decisions]
   r.update(scope=scope,subscriber_delay_minutes=a.delay,months=ms,net_R=sum(rs),expectancy_R=statistics_mean(rs),decision_frequency=len(a.decisions)/days,active_days=len({d['opened']//86400000 for d in a.decisions}),fees=fee_outcomes(a.balance-a.initial,days,len(ms)),signal_eligibility='Source allowlist only; admission/release/transport NOT certified',missed_before_entry=sum(missed[(id,a.delay)] for id in a.ids))
   cases[f'{scope}:{a.name}:{a.initial}:{a.delay}:{a.stress}']=dict(summary=r,decisions=a.decisions,exit_fills=a.fills)
  print(scope,len(jobs),'subscriber sensitivities complete',flush=True)
 payload=dict(method='Hypothetical subscriber follows actual rendered1.5R BE checkpoint with explicitly assumed50% partial there and remainder at unchanged canonical final target; fixed1% risk/3% aggregate. Not current source full-exit performance, not canonical paper accounting or delivered signals.',source_ledger=ledger_summary,cases=cases,limitations=['Actual Telegram message does not specify50% partial size; this is a declared subscriber sensitivity, not measured behavior.','15/30min delays use native openings, cannot establish seconds-level fills.','Current source allowlist four Crypto configurations; continuation and fastDOGE/LTC sources excluded.','No verified measured release/SQL admission/delivery; all frequencies are conditional account-actionable sensitivities, not publishable/delivered counts.','Account volume minimums/fees/funding/locks included; historical filters/mark/margin remain scenario assumptions.','Actual evaluator uses spot latest ticker/legacy6h expiry fallback and no TP1 BE mutation; cannot reconstruct its polling history from candles. No equivalence to subscriber PnL claimed.'])
 (OUT/'vip-receipts.json.gz').write_bytes(gzip.compress(json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0));payload['cases']={k:v['summary'] for k,v in cases.items()};(OUT/'vip-summary.json').write_text(json.dumps(payload,indent=2,allow_nan=False)+'\n')
def statistics_mean(xs):return sum(xs)/len(xs) if xs else None
if __name__=='__main__':run()
