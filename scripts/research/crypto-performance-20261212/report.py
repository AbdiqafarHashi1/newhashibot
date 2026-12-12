"""Report all trials without changing the nominees after validation."""
from pathlib import Path
from statistics import median
import csv,gzip,json,hashlib,pickle
from grid import OUT,ROOT,CONTROLS,configurations
from study import numeric_json,assemble
from features import CACHE,START,SPLIT,END
from account_replay import Account

def read(period):
 p=OUT/f'{period}.json'
 return json.loads(p.read_text() if p.exists() else gzip.decompress(p.with_suffix('.json.gz').read_bytes()))

def write(path,value):path.write_text(json.dumps(value,indent=2,allow_nan=False,default=numeric_json)+'\n')

def compact(row):
 m=row['metrics'];keys=('return_pct','trades_per_calendar_day','win_rate_pct','net_profit_factor','drawdown_pct','failure','monthly_30pct_count','rolling_90d_windows','rolling_90d_doubled_count','rolling_90d_median_pct','max_margin_equity_pct') if row['mode'] in ('VIP','PERSONAL') else ('starts','completed','complete_rate_pct','by_day','passing_median_days','failures','censored','worst_drawdown_pct','numeric_conditions_at_target')
 return {k:m.get(k) for k in keys}

def qualifies(row):
 m=row['metrics'];mode=row['mode']
 if mode=='VIP':return 4<=m['trades_per_calendar_day']<=5 and 65<=m['win_rate_pct']<=75 and (m['net_profit_factor'] or 0)>=1.5
 if mode=='PERSONAL':return not m['failure'] and 2<=m['trades_per_calendar_day']<=3 and len(m['months'])>=10 and all(x['return_pct']>=30 for x in m['months']) and m['rolling_90d_windows']>0 and m['rolling_90d_doubled_count']==m['rolling_90d_windows']
 if mode.endswith('_EVAL'):return m['complete_rate_pct']>=70 and m['by_day']['30']>m['starts']/2
 return False # No payout approval or repeated-cycle commercial proof in OHLC replay.

def main():
 development=read('development')['rows'];validation=read('validation')['rows'];rows=development+validation
 nominees=json.loads((OUT/'nominees-before-validation.json').read_text());counts=json.loads((OUT/'execution-counts.json').read_text())
 inputs=json.loads((OUT/'inputs.json').read_text());scenarios=json.loads((OUT/'personal-risk-scenarios.json').read_text())['rows']
 lookup={(r['config'],r['mode'],r['period'],r['cost']):r for r in rows};summary={}
 for mode,ids in nominees['ids'].items():
  names=list(dict.fromkeys([*ids,'CONTROL_CELL47','CONTROL_PERSONAL_H4']))
  comparisons={name:{period:{cost:compact(lookup[name,mode,period,cost]) for cost in ('ordinary','adverse')} for period in ('development','validation')} for name in names}
  relevant=[r for r in validation if r['mode']==mode and r['cost']=='adverse' and r['config'][1:].isdigit()]
  key=(lambda r:r['metrics']['net_profit_factor'] or 0) if mode=='VIP' else (lambda r:r['metrics']['return_pct']) if mode=='PERSONAL' else (lambda r:r['metrics']['completed'])
  best=max(relevant,key=key)
  summary[mode]={'frozen_nominees':ids,'comparisons':comparisons,'new_grid_adverse_validation_full_goal_matches':sum(qualifies(r) for r in relevant),
   'validation_only_diagnostic_maximum_not_a_selection':{'config':best['config'],'metrics':compact(best)}}
 # Retained original three-asset Personal control, not a new hypothesis and
 # not used to reselect the frozen nominees after validation.
 pack=pickle.loads((CACHE/'features.pkl').read_bytes());control=CONTROLS[1];offers=assemble(pack,control)
 core={i:[s for s in group if s[0]<3] for i,group in offers.items()};retained=[]
 for period,(start,end) in (('development',(START,SPLIT)),('validation',(SPLIT,END))):
  for cost in ('ordinary','adverse'):
   retained.append({'control':'ORIGINAL_CORE3_PERSONAL_2PCT_TWO_SLOTS_HOURLY_PROXY','period':period,'cost':cost,
    'metrics':Account(pack,core,control,'PERSONAL',start,end,cost=cost,risk=.02,slots=2).run()})
 write(OUT/'retained-personal-core3-control.json',{'selection_effect':'none; prescribed retained-control benchmark','rows':retained})
 result={'schema':'crypto-performance-summary/v1','date':'2026-12-12','decision':'Retain prior releases. No new candidate meets the full mode requirement or earns automatic promotion.',
  'counts':{**counts,'personal_risk_scenarios':len(scenarios),'nominee_ledger_replays':48,'extra_core3_retained_control_replays':4,
    'total_successfully_reported_account_replays':counts['full_account_replays']+len(scenarios)+48+4,
    'mechanisms':6,'genuinely_new_mechanisms':2,'primary_archives':970,'checksum_verified_daily_mark_supplements':len(inputs['hourly'])-750},
  'chronology':{'development':'2025-01-01 through2025-12-31','validation':'2026-01-01 through2026-10-31','both_previously_researched':True,'excluded':'All November/December2026 data'},
  'modes':summary,'all_candidate_promotions':[],
  'retained_original_personal_control':retained,
  'prior_vip_benchmark_not_newly_replayed':{'source':'docs/research/crypto-vip-signal-mode/RESULTS.md','period':'Jan–Oct2026','basis_breadth_closes':1601,'calendar_days':304,'trades_per_day':5.27,'win_rate_pct':47.22,'net_profit_factor':1.049,'adverse_profitable':False,'current_customer_release_unchanged':True},
  'limitations':['104 configurations are not104 independent edges:6 entry families,3 variants,4 exits and predefined combinations. Risk scenarios are sizing variations.',
   'Prior market periods are reused; chronological validation is not an untouched holdout. Cohorts overlap and are dependent.',
   '10 retained contracts; no survivorship-free market claim. Original3-asset Personal2% control is separately reported. Existing20-asset release remains unchanged.',
   'Hourly trade/mark replay with actual funding and fixed cost scenarios cannot certify broker/Bybit spread,tick,liquidation,margin-tier or provider fill parity.',
   'CFT reset00:05 is approximated at hourly boundary; tighter margin assumptions/current public rules make these controls different from earlier legacy-engine receipts.',
   'Payouts are not approved. Repeat-cycle debits are explicit hypothetical review/reset assumptions.',
   'Development froze two nominees/mode before validation. Validation-only maxima are diagnostics, not replacement winners.',
   'The first execution attempt failed at JSON checkpoint serialization of a NumPy integer; it produced no published outcome set or nominee selection. The repaired successful run is counted once.'],
  'reproduction':['python scripts/research/crypto-performance-20261212/grid.py','python scripts/research/crypto-performance-20261212/acquire.py --minutes --workers 12','python scripts/research/crypto-performance-20261212/features.py','python scripts/research/crypto-performance-20261212/study.py --workers 6','python scripts/research/crypto-performance-20261212/report.py'],
 }
 write(OUT/'summary.json',result)
 with (OUT/'all-trials.csv').open('w',newline='') as f:
  fields=['config','families','variant','exit','mechanism','mode','cost','period','return_pct','trades_per_calendar_day','win_rate_pct','net_profit_factor','drawdown_pct','failure','starts','completed','complete_rate_pct','within30','within60','within90','within180','passing_median_days','numeric_conditions_at_target','censored']
  writer=csv.DictWriter(f,fields);writer.writeheader()
  for r in rows:
   m=r['metrics'];out={k:r[k] for k in fields if k in r};out['families']='+'.join(r['families'])
   out.update({k:m[k] for k in fields if k in m});out.update({f'within{d}':m.get('by_day',{}).get(str(d),'') for d in (30,60,90,180)})
   writer.writerow(out)
 # Full account/cohort records remain complete, compressed deterministically.
 for period in ('development','validation'):
  p=OUT/f'{period}.json'
  if p.exists():p.with_suffix('.json.gz').write_bytes(gzip.compress(p.read_bytes(),mtime=0));p.unlink()
 serialization=[]
 for period in ('development','validation'):
  p=OUT/f'{period}.json.gz';packed=p.read_bytes();raw=gzip.decompress(packed)
  serialization.append({'file':p.name,'format':'UTF-8 JSON, gzip mtime=0; lossless, no numeric rounding','raw_bytes':len(raw),'gzip_bytes':len(packed),'raw_sha256':hashlib.sha256(raw).hexdigest(),'gzip_sha256':hashlib.sha256(packed).hexdigest()})
 write(OUT/'serialization.json',{'schema':'lossless-json-storage/v1','files':serialization})
 lines=['# Crypto performance results —12December2026','',result['decision'],'',
  f"The completed run reports**{result['counts']['total_successfully_reported_account_replays']:,} account replays**:104new configurations,3 grid controls,2cost assumptions,6modes,and2previously researched chronological periods. There are6entry families;2are new mechanism hypotheses. The additional Personalrisk/slot scenarios change sizing, not the edge.",'',
  '## What survived validation','',
  '| Mode | Retained Cell47 under this study, adverse costs | Decision |','|---|---|---|']
 for mode in nominees['ids']:
  m=summary[mode]['comparisons']['CONTROL_CELL47']['validation']['adverse']
  if mode in ('VIP','PERSONAL'):description=f"{m['trades_per_calendar_day']:.2f} closes/day;{m['win_rate_pct']:.2f}%wins;PF{m['net_profit_factor']:.3f};return{m['return_pct']:+.2f}%"
  else:description=f"{m['completed']}/{m['starts']} objectives;{m['by_day']['30']}/{m['starts']} within30days;passingmedian{m['passing_median_days']:.2f}days" if m['passing_median_days'] else f"{m['completed']}/{m['starts']} objectives"
  lines.append(f'|{mode}|{description}|No new qualifying promotion|')
 lines+=['','The frozen development nominees did not establish an improvement in the later period. The survival-first development ranking selected low-activity variants for evaluation; these completed no validation challenges. This failed selection is retained in the report. The existing Cell47 control is stronger in validation and remains available; it is not retroactively declared a newly selected discovery.','',
  'A validation-only CFT combination completed12/18 adverse-cost cohorts, but only4/18 within30days. That misses both the70% overall target and the majority-within30days condition. The highest validation VIP profit factor among new configurations was only1.069, with insufficient cadence and win rate. A new-flow Personal variant gained46.31% over the ten-month validation window but reached the20% peak guard and averaged0.57closes/day. Those figures do not satisfy30%monthly,90-day doubling and2–3trades/day.','',
  'The existing VIP basis/breadth benchmark is a prior measured result, not one of this run’s new outcomes:5.27closes/day,47.22%wins,PF1.049, with adverse-cost performance negative. The existing20-asset Personalrelease and the original controls were not rewritten. A separately executed3-asset Personal2% control is included in the companion file.','',
  '## Evidence and boundaries','',
  'The exact104-row grid and SHA256 were saved before outcomes. All970 primary public archives and10 daily mark supplements passed publisher checksum checks. Minute records were checked for continuity and bounds; hourly trade/mark data and variable-interval funding were validated. November/December2026 were excluded. The development and validation dates had already been used in earlier research, so this is reused chronological validation.','',
  'Entries use completed bars and the next open. Costs are6bpsfee plus5bpsslippage per side, stressed to6+10bps. Funding is charged on carried positions. Ambiguous brackets choose the stop; partial positions count as one complete trade, including all fees and funding. MarkOHLC bounds account equity, with conservative stop constraints. End positions are liquidated with costs and reported.','',
  'The quarter-hour flow and BTC-flow propagation mechanisms are original hypotheses inspired by public research. Minute taker-flow aggregation is not a replication of the paper’s tick/order-book study. No paper is treated as proof that a tradable net edge exists here.','',
  '## Runtime decisions','',
  'Keep the existing VIP, Personal and Cell47 releases. No new configuration is automatically promoted. Customer Cell47 native MT5 C1/C2/C6 selection is available through existing account permission and native execution checks. New customBybitstrategy modules remain adapter-specific. Actual HyroInstant has a distinct source-pinned program on the firm’s required Bybitdemo endpoint; it is separate from sandbox emulation and from BybitPersonal live accounts. Entry requires account-specific provider permission for the strategy, signed history, exact day-equity evidence, persistent warnings and the actual cycle ledger. An internal3% objective does not confirm a provider payout.','',
  '## Complete deliverables','',
  '- `summary.json`: compact results, all frozen nominees and both retained controls by mode/cost/period.','- `all-trials.csv`: all2,568 mode/cost/period comparisons.','- `development.json.gz` and `validation.json.gz`: full account/cohort records.','- `nominees-before-validation.json`: frozen selection and development scores.','- `personal-risk-scenarios.json`: all risk/slot scenarios, including guard failures and margin assumptions.','- `nominee-ledgers.json.gz`: complete trade/entry/equity/cycle ledgers for frozen nominees.','- `retained-personal-core3-control.json`: original3-asset2%control, separately executed.','- `grid.json`, `grid.sha256`, `inputs.json`, `PROTOCOL.md`: prespecification and input provenance.','',
  '## Reproduce','', '```bash',*result['reproduction'],'```','',
  '## Primary sources','',
  '- [Kim and Hansen, quarter-hour effect](https://arxiv.org/abs/2607.09426).','- [Liu and Tsyvinski, Risks and Returns of Cryptocurrency](https://www.nber.org/papers/w24877).','- [Liu, Tsyvinski and Wu, Common Risk Factors in Cryptocurrency](https://www.nber.org/papers/w25882).','- [CFT current FAQ](https://cryptofundtrader.com/faq/).','- [Hyro qualifying trading days](https://www.hyrotrader.com/faq/evaluation-process/minimum-trading-days/).','- [Hyro daily drawdown](https://www.hyrotrader.com/faq/rules/how-is-the-5-daily-drawdown-calculated/).','- [Hyro funded exposure limits](https://www.hyrotrader.com/faq/rules/are-there-any-other-rules-for-a-funded-account/).','- [Hyro Instant first payout](https://www.hyrotrader.com/faq/hyrotrader-account/how-does-the-first-payout-work-on-hyro-instant/).','- [Hyro automation conditions](https://www.hyrotrader.com/blog/prop-firms-that-allow-bots/).','- [Bybit closed-position API](https://bybit-exchange.github.io/docs/v5/position/close-pnl).','']
 (OUT/'RESULTS.md').write_text('\n'.join(lines))
 files=[*Path(__file__).parent.glob('*.py'),ROOT/'tests/operations/test_crypto_performance_20261212.py',*OUT.glob('*')]
 manifest={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in files if p.is_file() and p.name!='sha256.json'}
 write(OUT/'sha256.json',manifest)
 print(json.dumps({'summary':str(OUT/'summary.json'),'all_trial_rows':len(rows),'reported_account_replays':result['counts']['total_successfully_reported_account_replays']},indent=2))

if __name__=='__main__':main()
