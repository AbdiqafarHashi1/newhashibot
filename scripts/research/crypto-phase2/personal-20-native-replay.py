"""Final native entry / 15m execution proxy at nominated 1% risk, two slots."""
import runpy,json,sys
from pathlib import Path
ns=runpy.run_path(str(Path(__file__).with_name('account-replay.py')),run_name='personal_native')
results=[]
for slip in (.0002,.001):
    x=ns['run']('PERSONAL',[ns['P']],ns['START'],ns['END'],.0005,slip,False,ns['symbols'],.5,2)
    results.append(x)
    print('NATIVE_20',json.dumps({k:x[k] for k in ('trades','active_days','average_entries_per_calendar_day','net_return_pct','worst_sampled_dd_pct','terminal','blocked')},allow_nan=False),file=sys.stderr,flush=True)
print(json.dumps(dict(schema='personal-20-native-entry-replay/v1',source_hashes=ns['hashes'],symbols=ns['symbols'],results=results,limitations='Exact native closed H4 entry evaluator with 960-bar history cap; 15m stop-first trade price proxy, hourly funding mark; modeled not connected venue fills or forward certification.'),allow_nan=False))
