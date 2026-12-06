"""Run from any directory with Python 3. No network."""
import csv
import gzip
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import mean

DATA = Path(__file__).resolve().parents[1] / 'mission1-qualification-b-20261202/data'
START, END = 1746057600000, 1754006400000
BAR = 900000
DAY = 96 * BAR
SYMBOLS = ('BTCUSDT', 'ETHUSDT', 'SOLUSDT')


def read(prefix, symbol, series):
    path = DATA / f'{prefix}-{symbol}-{series}-{START}-{END}.json.gz'
    with gzip.open(path) as stream:
        return json.load(stream)


def net(entry, exit_price, funding, cost):
    return 10000 * (exit_price - entry - funding) / entry - cost * (1 + exit_price / entry)


def replay():
    candles, funding = {}, {}
    for symbol in SYMBOLS:
        rows = read('klines', symbol, '15m')
        assert [r[0] for r in rows] == list(range(START, END, BAR))
        candles[symbol] = {r[0]: list(map(float, r[1:5])) for r in rows}
        funding[symbol] = read('funding', symbol, 'rates')
    groups = defaultdict(list)
    days = defaultdict(int)
    for day in range(START + DAY, END, DAY):
        month = datetime.fromtimestamp(day / 1000, timezone.utc).strftime('%Y-%m')
        days[month] += 1
        scores = {s: candles[s][day-BAR][3] / candles[s][day-DAY][0] - 1 for s in SYMBOLS}
        leader = max(SYMBOLS, key=scores.get)
        if scores[leader] <= 0:
            continue
        for arm, offset, field in [('0', 1, 0), ('5_low_net', 1, 1), ('5_high_net', 1, 2), ('15', 2, 0)]:
            for cost in (8, 15):
                results = {}
                for s in SYMBOLS:
                    events = [f for f in funding[s] if day+offset*BAR < f['fundingTime'] < day+95*BAR]
                    assert len(events) == 2
                    paid = sum(float(f['markPrice'])*float(f['fundingRate']) for f in events)
                    results[s] = net(candles[s][day+offset*BAR][field], candles[s][day+95*BAR][0], paid, cost)
                for period in (month, 'ALL'):
                    groups[period, arm, cost].append((results[leader], mean(results.values())))
    days['ALL'] = sum(days.values())
    out = csv.writer(sys.stdout, lineterminator='\n')
    out.writerow('period delay cost_bps_side candidates days inactive count_per_day net_bps control_bps excess_bps win_pct PF'.split())
    for (period, arm, cost), pairs in groups.items():
        values, control = zip(*pairs)
        losses = -sum(v for v in values if v < 0)
        out.writerow([period, arm, cost, len(values), days[period], days[period]-len(values),
                      round(len(values)/days[period], 3), round(mean(values), 3), round(mean(control), 3),
                      round(mean(values)-mean(control), 3), round(100*mean(v > 0 for v in values), 2),
                      round(sum(v for v in values if v > 0)/losses, 3) if losses else 'inf'])


if __name__ == '__main__':
    replay()
