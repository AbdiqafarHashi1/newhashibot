"""Offline comparison at recorded quotes. Input comes from intraday-capture.sql."""
import json
from pathlib import Path
from statistics import mean
import sys


def rows(prefix):
    for path in sorted(Path(sys.argv[1]).glob(prefix + '-*.json')):
        yield from json.loads(path.read_text())


width = {'5m': 300000, '15m': 900000, '1h': 3600000}
bars = {(r['s'], width[r['f']]): {z[0]: list(map(float, z[1:])) for z in r['bars']}
        for r in rows('bbox369')}


def score(x):
    # No credit for pre-quote extremes. Exclude incomplete horizons, even
    # when the visible history contains an apparent early exit.
    w, t, h, d = x['w'], x['t'], x['h'], x['d']
    b = bars.get((x['s'], w), {})
    if not (x['e'] and x['c'] and x['q'] and t <= x['q'] < t + w):
        return
    if not all(t + j*w in b for j in range(1, h+1)):
        return
    entry, stop, target, cost = map(float, (x['e'], x['sl'], x['tp'], x['c']))
    risk, reward = d*(entry-stop), d*(target-entry)
    if min(risk, reward, cost) <= 0:
        return
    for j in range(1, h+1):
        opening, high, low, close = [d*(p-entry) for p in b[t+j*w]]
        best, worst = max(high, low), min(high, low)
        if j == 1 and t < x['q']:
            opening = 0
            best = worst = close
        if worst <= -risk or best >= reward or j == h:
            gain = min(opening, -risk) if worst <= -risk else reward if best >= reward else close
            x.update(net=(gain-cost)/(risk+cost), end=t+j*w)
            return


def summarize(group):
    busy, net = {}, []
    for x in sorted(group, key=lambda y: (y['t'], y['f'])):
        if 'net' not in x or x['t'] < busy.get(x['s'], 0):
            continue
        busy[x['s']] = x['end']
        net.append(x['net'])
    return len(group), len(net), sum(r > 0 for r in net), round(mean(net), 3) if net else None


samples = list(rows('rows369'))
for sample in samples:
    score(sample)
print('market track family (count, non-overlapping scored, positive, mean R)')
for market, track in sorted({(x['m'], x['k']) for x in samples}):
    cohort = [x for x in samples if x['k'] == track and x['m'] == market]
    for family in ['ALL'] + sorted({x['f'] for x in cohort}):
        group = [x for x in cohort if family in ('ALL', x['f'])]
        admitted = [x for x in group if x['ok']]
        held = [x for x in group if x['p'] and not x['l'] and x['g'] == 'HOLD' and not x['missing']]
        failed = [x for x in group if not x['p'] or x['l']]
        print(market, track, family, len(group), 'admitted', summarize(admitted),
              'context held', summarize(held), 'price or local failure', summarize(failed))
