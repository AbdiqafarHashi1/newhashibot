"""Execute the prespecified grid, freeze nominees, then score reused validation."""
from pathlib import Path
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor,as_completed
from multiprocessing import get_context
from statistics import median
import argparse,pickle,json,gzip,hashlib,os
import numpy as np
from grid import freeze,configurations,CONTROLS,FAMILIES,OUT,ROOT
from features import CACHE,START,SPLIT,END,H,data
from account_replay import Account,summarize_cohorts,DAY

PACK=None;OFFERS={};MODES=('VIP','PERSONAL','CFT_EVAL','HYRO_EVAL','FUNDED','INSTANT')

def assemble(pack,config):
 if config['id']=='CONTROL_CELL47':return pack['control']
 out=defaultdict(list)
 for family in config['families']:
  for i,items in pack['signals'][(family,config['variant'])].items():out[i].extend(items)
 for items in out.values():items.sort(key=lambda x:((*FAMILIES,'OFF_PHASE_FLOW').index(x[4]),x[0],-x[1]))
 return dict(out)

def months(start,end):
 return [data.epoch(f'{y}-{m:02}-01') for y in (2025,2026) for m in range(1,13) if start<=data.epoch(f'{y}-{m:02}-01')<end]

def evaluate(job):
 config,mode,cost,period=job;start,end=(START,SPLIT) if period=='development' else (SPLIT,END)
 offers=OFFERS[config['id']]
 row=dict(config=config['id'],families=config['families'],variant=config['variant'],exit=config['exit'],mechanism=config['mechanism'],mode=mode,cost=cost,period=period)
 if mode in ('VIP','PERSONAL'):
  row['metrics']=Account(PACK,offers,config,mode,start,end,cost=cost).run()
 else:
  # Enough follow-up for the same 180-day comparison on both chronological
  # slices; later starts are excluded, not counted as failures.
  span=180*DAY if mode.endswith('_EVAL') else 90*DAY
  starts=list(range(start,end-span+1,7*DAY)) if mode.endswith('_EVAL') else [at for at in months(start,end) if at+span<=end]
  cases=[Account(PACK,offers,config,mode,at,at+span,cost=cost).run() for at in starts]
  row['cohorts']=cases;row['metrics']=summarize_cohorts(cases)
 return row

def score(row):
 m=row['metrics'];mode=row['mode']
 if mode=='VIP':
  pf=m['net_profit_factor'] or 0.;cad=m['trades_per_calendar_day'];win=m['win_rate_pct']
  viable=m['net_r']>0 and pf>1 and not m['failure']
  gap=max(0,4-cad)/4+max(0,cad-5)/5+max(0,65-win)/65+max(0,1.5-pf)/1.5
  return (viable,-gap,pf,m['net_r'],-m['drawdown_pct'])
 if mode=='PERSONAL':
  monthly=median(x['return_pct'] for x in m['months']) if m['months'] else -100
  rolling=m['rolling_90d_median_pct'] if m['rolling_90d_median_pct'] is not None else -100
  viable=m['return_pct']>0 and not m['failure']
  gap=max(0,30-monthly)/30+max(0,100-rolling)/100+max(0,2-m['trades_per_calendar_day'])/2
  return (viable,-gap,monthly,-m['drawdown_pct'],m['return_pct'])
 n=m['starts'] or 1;rate=m['complete_rate_pct'];early=m['by_day']['30']/n
 # Objectives do not imply that a provider has approved a payout.
 numeric=m['numeric_conditions_at_target']/n if mode=='INSTANT' else rate/100
 return (not m['failures'] and rate>0,rate,early,numeric,-m['worst_drawdown_pct'])

def save_json(path,value):
 raw=(json.dumps(value,indent=2,allow_nan=False,default=numeric_json)+'\n').encode();path.write_bytes(raw);return hashlib.sha256(raw).hexdigest()

def numeric_json(value):
 if isinstance(value,np.generic):return value.item()
 raise TypeError(f'Unserializable study value {type(value).__name__}')

def execute(period,configs,workers):
 jobs=[(config,mode,cost,period) for config in configs for mode in MODES for cost in ('ordinary','adverse')]
 rows=[]
 with ProcessPoolExecutor(max_workers=workers,mp_context=get_context('fork')) as pool:
  pending={pool.submit(evaluate,j):j for j in jobs}
  for future in as_completed(pending):
   rows.append(future.result())
   if len(rows)%24==0 or len(rows)==len(jobs):
    print(period,len(rows),'/',len(jobs),flush=True)
    save_json(CACHE/f'{period}-checkpoint.json',rows)
 rows.sort(key=lambda x:(x['mode'],x['config'],x['cost']))
 digest=save_json(OUT/f'{period}.json',{'schema':'crypto-performance-all-trials/v1','period':period,'rows':rows})
 print(period,'complete',digest,flush=True)
 return rows

def nominate(development,configs):
 ids={c['id']:c for c in configs};selected={};details={}
 for mode in MODES:
  rows=[r for r in development if r['mode']==mode and r['cost']=='adverse' and ids[r['config']]['mechanism']!='negative_control_not_selection_candidate']
  rows.sort(key=lambda r:(score(r),-len(r['families']),-int(r['config'][1:]) if r['config'][1:].isdigit() else 0),reverse=True)
  selected[mode]=[r['config'] for r in rows[:2]]
  details[mode]=[dict(config=r['config'],adverse_development_score=score(r),metrics=r['metrics']) for r in rows[:2]]
 result={'schema':'crypto-performance-frozen-nominees/v1','selection_input':'development.json only','selection_rule':'PROTOCOL.md lexicographic adverse-cost viability, goal distance, simplicity','ids':selected,'details':details,'commercial_qualification':False}
 target=OUT/'nominees-before-validation.json'
 if target.exists() and json.loads(target.read_text())!=result:raise RuntimeError('Existing nominees differ; no validation-driven reselection permitted')
 digest=save_json(target,result);print('NOMINEES_FROZEN',digest,selected,flush=True)
 return selected

def scenario(job):
 config,period,cost,risk,slots=job;start,end=(START,SPLIT) if period=='development' else (SPLIT,END)
 return dict(config=config['id'],period=period,risk_pct=100*risk,slots=slots,cost=cost,
  metrics=Account(PACK,OFFERS[config['id']],config,'PERSONAL',start,end,cost=cost,risk=risk,slots=slots).run())

def detailed(selected,configs,workers):
 ids={x['id']:x for x in configs};personal=list(dict.fromkeys([*selected['PERSONAL'],'CONTROL_PERSONAL_H4']))
 jobs=[(ids[name],period,cost,risk,slots) for name in personal for period in ('development','validation') for cost in ('ordinary','adverse') for risk in (.01,.02,.03,.04) for slots in (1,2,3)]
 with ProcessPoolExecutor(max_workers=workers,mp_context=get_context('fork')) as pool:scenarios=list(pool.map(scenario,jobs))
 save_json(OUT/'personal-risk-scenarios.json',{'schema':'crypto-personal-risk-scenarios/v1','edge_claim':False,'rows':scenarios})
 ledger=[]
 for mode,names in selected.items():
  for name in names:
   for period,(start,end) in (('development',(START,SPLIT)),('validation',(SPLIT,END))):
    for cost in ('ordinary','adverse'):
     row=Account(PACK,OFFERS[name],ids[name],mode,start,end,cost=cost,repeat=mode in ('FUNDED','INSTANT'),ledger=True).run()
     ledger.append(dict(config=name,period=period,**row))
 raw=json.dumps({'schema':'crypto-performance-nominee-ledgers/v1','repeat_cycle_assumption':'Eligible target, hypothetical approval/reset, restart no earlier than next UTC day. No payout actually approved.','rows':ledger},separators=(',',':'),allow_nan=False,default=numeric_json).encode()
 (OUT/'nominee-ledgers.json.gz').write_bytes(gzip.compress(raw,mtime=0))

def main():
 global PACK,OFFERS
 p=argparse.ArgumentParser();p.add_argument('--workers',type=int,default=6);p.add_argument('--resume',action='store_true');args=p.parse_args()
 freeze();PACK=pickle.loads((CACHE/'features.pkl').read_bytes());configs=[*configurations(),*CONTROLS]
 OFFERS={c['id']:assemble(PACK,c) for c in configs}
 path=OUT/'development.json';packed=path.with_suffix('.json.gz')
 development=json.loads(path.read_text() if path.exists() else gzip.decompress(packed.read_bytes()))['rows'] if args.resume and (path.exists() or packed.exists()) else execute('development',configs,args.workers)
 selected=nominate(development,configs)
 path=OUT/'validation.json';packed=path.with_suffix('.json.gz')
 validation=json.loads(path.read_text() if path.exists() else gzip.decompress(packed.read_bytes()))['rows'] if args.resume and (path.exists() or packed.exists()) else execute('validation',configs,args.workers)
 detailed(selected,configs,args.workers)
 counts={'new_configs':104,'control_configs':3,'mode_cost_period_rows':len(development)+len(validation),
  'full_account_replays':sum(len(r.get('cohorts',[])) or 1 for r in development+validation),
  'validation_reused_not_untouched':True,'grid_sha256':(OUT/'grid.sha256').read_text().strip()}
 save_json(OUT/'execution-counts.json',counts);print('STUDY_COMPLETE',counts,flush=True)

if __name__=='__main__':main()
