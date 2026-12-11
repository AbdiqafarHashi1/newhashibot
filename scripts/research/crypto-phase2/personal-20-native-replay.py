"""Final Personal comparison. Same native H4 entries, no new indicator search.
Freeze risk/exit grid before looking at the results; retain failed accounts.
No release or live-order authority.
"""
import runpy,json,sys,math
from pathlib import Path
ns=runpy.run_path(str(Path(__file__).with_name('account-replay.py')),run_name='personal_native')
results=[]
start,end=ns['START'],ns['END']
months=(end-start)/(365.2425/12*86400000)
def report(x,settings):
    values=list(x['monthly_returns_pct'].values())
    # Include inactivity after a terminal stop, not just profitable traded months.
    x.update(settings=settings,monthly_geometric_pct=100*((x['end_balance']/5000)**(1/months)-1) if x['end_balance']>0 else -100,
             negative_months=sum(v<0 for v in values),positive_months=sum(v>0 for v in values),
             first_window_months=len(values))
    results.append(x)
    print('NATIVE_20',json.dumps({k:x[k] for k in ('settings','trades','active_days','average_entries_per_calendar_day','net_return_pct','monthly_geometric_pct','worst_sampled_dd_pct','terminal','blocked','negative_months')},allow_nan=False),file=sys.stderr,flush=True)
for slip in (.0002,.001):
    # Exact reference is unchanged.
    report(ns['run']('PERSONAL',[ns['P']],start,end,.0005,slip,False,ns['symbols'],.5,2),
           dict(risk=.01,slots=2,reward=5,max_drawdown=.20,aggregate=.04,reference=True))
    for risk in (.015,.02,.025,.03):
        for slots in (2,3):
            for reward in (3,5):
                for dd in (.20,.30):
                    settings=dict(risk=risk,slots=slots,reward=reward,max_drawdown=dd,aggregate=.045 if slots==2 else .06)
                    x=ns['run']('PERSONAL',[ns['P']],start,end,.0005,slip,False,ns['symbols'],1.,slots,personal=settings)
                    report(x,settings)
print(json.dumps(dict(schema='personal-20-native-aggressive-grid/v2',source_hashes=ns['hashes'],symbols=ns['symbols'],results=results,limitations='Exact native closed H4 entry evaluator with 960-bar history cap; alternative exits and sizing are research only; 15m stop-first trade-price proxy, hourly funding mark; no connected venue fills or independent qualification. All stopped accounts retained.'),allow_nan=False))
