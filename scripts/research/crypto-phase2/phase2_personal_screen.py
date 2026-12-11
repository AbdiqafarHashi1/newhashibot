"""Personal single-engine comparison: never reactivate mixed, Turbo or conservative products."""
import json,runpy,sys
from pathlib import Path
from collections import Counter
base=Path(__file__).with_name('account-replay.py')
ns=runpy.run_path(str(base),run_name='personal_screen')
run=ns['run'];start,end=ns['START'],ns['END'];symbols=ns['symbols'];day=ns['D']
results=[]
for family in (ns['P'],ns['S'],ns['E']):
    # Supplementary strategies are measured standalone, not deployed as a mixed configuration.
    for width in sorted(set([3,min(5,len(symbols)),len(symbols)])):
        universe=symbols[:width]
        if not any(x['family']==family and x['symbol'] in universe for x in ns['source']['offers']):continue
        windows=[(start,end)]
        if end-start>=90*day:windows.extend((a,a+30*day) for a in range(start,end-30*day+1,30*day))
        for fee,slip in ((.0005,.0002),(.0005,.001)):
            for slots in (1,2):
                for a,b in windows:
                    r=run('PERSONAL',[family],a,b,fee,slip,False,universe,1,slots)
                    results.append({'watchlist':universe,'slots':slots,**r,
                        'zero_entry_days':(b-a)//day-r['active_days']})
report={'schema':'phase2-personal-single-engine/v1','scope':ns['source'].get('scope'),
        'source_hashes':ns['hashes'],'offer_counts':dict(Counter(x['family'] for x in ns['source']['offers'])),
        'results':results,'limitations':'Reused development data only, 3/5/10 native assets as available. No 15/20/30 asset transfer; no independent qualification; no live execution or promotion.'}
print(json.dumps(report,indent=2,allow_nan=False))
