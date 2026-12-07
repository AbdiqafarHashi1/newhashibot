"""Aggregate first confirmed fixture events and terminal outcomes only."""
import gzip,json,sys
from collections import Counter
from pathlib import Path
from statistics import mean

result=json.loads(gzip.decompress(Path(sys.argv[1]).read_bytes()))
for arm,data in result.items():
    for panel,row in data['scored'].items():
        launches={s['id']:s for s in row['launches']}
        dates={x['at'][:10] for x in row['trades']}
        print(arm,panel,'launches',len(launches),'active days',len(dates),'inactive',row['daysWithoutSignals'])
        for condition in ['bullish','sideways','bearish']:
            denom=sum(v==condition for v in data['regimes'].values())
            selected=[x for x in launches.values() if x['condition']==condition]
            subset=[t for t in row['trades'] if t['delay']==15 and t['cost']==15 and launches[t['id']]['condition']==condition]
            vals=[t['netR'] for t in subset if t['status']=='COMPLETED']
            print(condition,'days',denom,'activeDays',len({t['at'][:10] for t in subset}),'launches',dict(Counter(x['side'] for x in selected)),'closed',len(vals),'wins',sum(v>0 for v in vals),'netR',round(sum(vals),3))
        for side in ['buy','sell','combined']:
            trades=[t for t in row['trades'] if t['delay']==15 and t['cost']==15 and (side=='combined' or launches[t['id']]['side']==side)]
            vals=[t['netR'] for t in trades if t['status']=='COMPLETED']
            wins=[v for v in vals if v>0];loss=[v for v in vals if v<0]
            print(side,dict(Counter(t['status'] for t in trades)), 'wins',len(wins),'sumR',round(sum(vals),3),'meanR',round(mean(vals),3) if vals else None,'avgWin',round(mean(wins),3) if wins else None,'avgLoss',round(mean(loss),3) if loss else None)
for panel in ['core','ten']:
    base={s['id'] for s in result['baseline']['scored'][panel]['launches']}
    gate={s['id'] for s in result['gate']['scored'][panel]['launches']}
    print(panel,'unchanged IDs',len(base & gate),'lost',len(base-gate),'newly admitted',len(gate-base))
