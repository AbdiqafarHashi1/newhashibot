"""Fixed 26-day universe/risk comparison. Research only; do not infer a 30-day result."""
from pathlib import Path
import runpy,json
ns=runpy.run_path(str(Path(__file__).with_name('account-replay.py')),run_name='expanded_replay')
run=ns['run']; start,end=ns['START'],ns['END']; P,S,E=[ns[k] for k in ('P','S','E')]
results=[]
for mode in ['PERSONAL','EVALUATION','FUNDED','INSTANT']:
 for name,scope in [('core',['BTCUSDT','ETHUSDT','SOLUSDT']),('expanded',ns['symbols'])]:
  for fee,slip in [(.0005,.0002),(.0005,.001)]:
   for label,risk,slots in [('original',1,2),('lower_risk',.5,1)]:
    for book,families in [('pullback',[P]),('mixed',[P,S,E])]:
     r=run(mode,families,start,end,fee,slip,mode!='PERSONAL',scope,risk,slots)
     results.append(dict(scope=name,profile=label,book=book,**r))
print(json.dumps({'scope':'26_DAY_REUSED_USDM_DEVELOPMENT_ONLY','source_hashes':ns['hashes'],'offers':dict(ns['Counter'](o['family'] for o in ns['source']['offers'])),'results':results,'limitations':'Previously used November 1-26 development archive; 15m marked proxy, not full month, provider parity or independent qualification. DOGE 15m aggregated from actual 5m. New asset scope is research only.'},indent=2))
