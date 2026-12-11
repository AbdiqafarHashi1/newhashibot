"""Fixed per-mode lineup, standalone, and account-target comparison on development data."""
from pathlib import Path
import json, sys, datetime as dt, runpy
source=Path(__file__).with_name('account-replay.py')
ns=runpy.run_path(str(source),run_name='mode_replay')
run=ns['run']; START=ns['START']; END=ns['END']; D=ns['D']; Q=ns['Q']
P,S,E,O=[ns[k] for k in ['P','S','E','O']]
configs={
 'PERSONAL_SMART':('PERSONAL',[P,S]),'PERSONAL_TURBO':('PERSONAL',[E]),
 'EVALUATION':('EVALUATION',[P,S,E,O]),'FUNDED':('FUNDED',[P,S,E]),'INSTANT':('INSTANT',[P,S,E]),
}
windows=[(START,END),(START,START+30*D),(START+31*D,START+61*D),(START+61*D,START+91*D)]
costs=[(.0005,.0002),(.0005,.001)]
results=[]; standalone=[]; account_target=[]
for profile,(mode,baseline) in configs.items():
 prefix='crypto.execution-'+profile.lower().replace('_','-')
 new=[prefix+'-countertrend-reclaim-v1',prefix+'-break-retest-v1']
 for fee,slip in costs:
  for start,end in windows:
   for label,lineup in [('BASELINE',baseline),('SPECIALIZED',new),('COMBINED',baseline+new)]:
    results.append(dict(profile=profile,lineup=label,**run(mode,lineup,start,end,fee,slip)))
   for family in new:
    standalone.append(dict(profile=family,**run(mode,[family],start,end,fee,slip)))
for mode,lineup in [('EVALUATION',[P,S,E]),('EVALUATION',[P,S,E,O]),('FUNDED',[P,S,E]),('INSTANT',[P,S,E])]:
 for fee,slip in costs:
  for start,end in windows:
   for policy in [False,True]:
    account_target.append(dict(account_target=policy,**run(mode,lineup,start,end,fee,slip,policy)))
post_pass=[]
for r in results:
 if r['profile']!='EVALUATION' or not r['full_pass']:continue
 start=int(dt.datetime.fromisoformat(r['full_pass']).timestamp()*1000)+Q;end=int(dt.datetime.fromisoformat(r['end']).timestamp()*1000)
 if start>=end:continue
 b=configs['FUNDED'][1];prefix='crypto.execution-funded';n=[prefix+'-countertrend-reclaim-v1',prefix+'-break-retest-v1']
 lineup={'BASELINE':b,'SPECIALIZED':n,'COMBINED':b+n}[r['lineup']]
 post_pass.append(dict(lineup=r['lineup'],evaluation_start=r['start'],evaluation_pass=r['full_pass'],**run('FUNDED',lineup,start,end,r['fee_per_side'],r['slippage_per_side'])))
print(json.dumps({'scope':'reused_development_only','source_hashes':ns['hashes'],'results':results,'standalone':standalone,'account_target':account_target,'post_pass_funded':post_pass,'limitations':'Same account simulator, no independent qualification. Turbo fixed-target comparison, not basket parity. Instant loss floor illustrative. Account target closes only on modeled open or close observations, after estimated costs.'},indent=2))
