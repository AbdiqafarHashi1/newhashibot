"""Attribution only; UTC day D uses C[D-1]/C[D-21]-1."""
import gzip,json,sys
from collections import Counter
from datetime import datetime,timezone
from pathlib import Path
from assemble import stamp
src=Path(sys.argv[1]);here=Path(__file__).parent
day=86400000
close={}
for tf,month in [('4h','2024-08'),('4h','2024-09'),('5m','2024-10')]:
    for r in json.load(gzip.open(src/f'BTCUSDT-{tf}-{month}.zip.json.gz')):
        close[r[0]//day]=float(r[4])
labels={}
for t in range(stamp('2024-10'),stamp('2024-11'),day):
    d=t//day;change=close[d-1]/close[d-21]-1
    labels[datetime.fromtimestamp(t/1000,timezone.utc).date().isoformat()]='bullish' if change>=.05 else 'bearish' if change<=-.05 else 'sideways'
scored=json.loads((src/'scored.json').read_text())
result={}
for arm in ['core','ten']:
    events=json.load(gzip.open(here/(arm+'-confirmed.json.gz')))
    stress_15={x['id']:x for x in scored[arm]['trades'] if x['delay']==15 and x['cost']==15}
    assert set(stress_15)=={s['event']['setupId'] for s in events}
    result[arm]={}
    for label in ['bullish','bearish','sideways']:
        group=[s for s in events if labels[s['event']['at'][:10]]==label]
        outcomes=[stress_15[s['event']['setupId']] for s in group]
        closed=[x['netR'] for x in outcomes if x['status']=='COMPLETED']
        loss=sum(r for r in closed if r<0)
        stress=dict(counts=Counter(x['status'] for x in outcomes),wins=sum(r>0 for r in closed),
                    meanR=sum(closed)/len(closed) if closed else None,sumR=sum(closed),
                    pf=-sum(r for r in closed if r>0)/loss if loss else None)
        result[arm][label]=dict(stress15=stress,days=sum(x==label for x in labels.values()),activeDays=len({s['event']['at'][:10] for s in group}),admitted=len(group),directions=Counter(s['side'] for s in group),strategyAndDirection=Counter(s['strategy']+'/'+s['side'] for s in group))
print(json.dumps(dict(labels=labels,arms=result),indent=2))
