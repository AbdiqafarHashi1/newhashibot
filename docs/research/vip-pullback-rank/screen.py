import csv
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'vip-prior-day-rs'))
from replay import BAR, DAY, START, END, SYMBOLS, read

rows = {s: {r[0]: r for r in read('klines', s, '15m')} for s in SYMBOLS}
leader = {}
for d in range(START + DAY, END, DAY):
    if any(not all(t in rows[s] for t in range(d-DAY, d, BAR)) for s in SYMBOLS):
        continue
    assert all(rows[s][d-BAR][6] == d-1 for s in SYMBOLS)
    leader[d] = max(sorted(SYMBOLS),
                    key=lambda s: float(rows[s][d-BAR][4]) / float(rows[s][d-DAY][1]))
receipts = json.loads((ROOT / 'mission1-commercial-e-20261203/vip-paper-source-replay.json').read_text())['receipts']
samples = []
for row in receipts:
    strategy, symbol, stamp = row['signal_id'].split('/')
    assert strategy == 'crypto.launch-trend-pullback-48-1.5-5' and symbol in SYMBOLS
    timestamp = int(stamp)
    d = timestamp // DAY * DAY
    if d in leader:
        month = datetime.fromtimestamp(timestamp / 1000, timezone.utc).strftime('%Y-%m')
        samples.append((month, symbol == leader[d], row))
w = csv.writer(sys.stdout, lineterminator='\n')
w.writerow('period arm proposals closed wins losses flat no_entry unresolved net_r'.split())
for period in (*sorted({m for m, _, _ in samples}), 'ALL'):
    for arm in ('baseline', 'prior_day_leader'):
        eligible = [r for m, match, r in samples if (period == 'ALL' or m == period)
                    and (arm == 'baseline' or match)]
        closed = [r['net_r'] for r in eligible if r['status'] == 'CLOSED']
        no_entry = sum(r['entry'] is None for r in eligible if r['status'] != 'CLOSED')
        w.writerow((period, arm, len(eligible), len(closed), sum(x > 0 for x in closed),
                    sum(x < 0 for x in closed), sum(x == 0 for x in closed), no_entry,
                    len(eligible)-len(closed)-no_entry, f'{sum(closed):.4f}'))
