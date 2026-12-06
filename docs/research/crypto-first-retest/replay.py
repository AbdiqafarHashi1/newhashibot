import csv
import gzip
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import mean

ROOT = Path(__file__).resolve().parents[1] / 'mission1-qualification-b-20261202'
START, END, BAR = 1746057600000, 1754006400000, 900000
IDS = ['crypto.launch-trend-pullback-48-1.5-5', 'crypto.m1-swing-continuation-4h-v1', 'retest']


def read(path):
    with gzip.open(ROOT/path) as f:
        return json.load(f)


def setups(rows):
    prior, today, side, used = [], [], 0, False
    for t, high, low, close in rows:
        if t % (96*BAR) == 0:
            prior, today, side, used = today, [], 0, False
        today.append((high, low))
        if len(prior) != 6 or used:
            continue
        top, bottom = max(x for x,y in prior), min(y for x,y in prior)
        if not side:
            side = int(close > top) - int(close < bottom)
        elif (low <= top if side == 1 else high >= bottom):
            used = True
            if (close > top if side == 1 else close < bottom):
                yield t+16*BAR, side, low if side == 1 else high


def fill(side,o,h,l,stop,target):
    if side*(o-stop) <= 0:
        return o
    if side*(o-target) >= 0:
        return target
    if l <= stop if side == 1 else h >= stop:
        return stop
    if h >= target if side == 1 else l <= target:
        return target


def checks():
    day = 96*BAR
    prior = [(i*16*BAR,10,8,9) for i in range(6)]
    case = prior+[(day,12,9,11),(day+16*BAR,12,10,11),(day+32*BAR,14,9,13)]
    assert list(setups(case[:-2])) == []
    assert list(setups(case)) == [(day+32*BAR,1,10)]
    assert list(setups(case[:7]+[(day+16*BAR,12,9,9)]+case[8:])) == []
    assert fill(1,10,13,8,9,12)==9 and fill(-1,10,12,7,11,8)==11
    assert fill(1,8,12,7,9,12)==8


def main():
    checks()
    source = read('signals.json.gz')['signals']
    outcomes = defaultdict(list)
    counts = defaultdict(int)
    for symbol in ('BTCUSDT','ETHUSDT','SOLUSDT'):
        def data(key,tf):
            return read(f'data/{key}-{symbol}-{tf}-{START}-{END}.json.gz')
        bars = [(r[0],*map(float,r[1:5])) for r in data('klines','15m')]
        assert [r[0] for r in bars] == list(range(START,END,BAR))
        four = [(b[0][0],max(x[2] for x in b),min(x[3] for x in b),b[-1][4])
                for i in range(0,len(bars),16) for b in [bars[i:i+16]]]
        events = defaultdict(list)
        for f in data('funding','rates'):
            events[int(f['fundingTime'])//BAR*BAR].append((int(f['fundingTime']),float(f['markPrice'])*float(f['fundingRate'])))
        for family in IDS:
            plans = {s['at']:(s['side'],s['stop'],s['target'],s['maximum_hold_ms']) for s in source if s['strategy_id']==family and s['symbol']==symbol}
            if family=='retest':
                plans = {t:(d,stop,None,96*BAR) for t,d,stop in setups(four)}
            active = False
            for t,o,h,l,c in bars:
                carried = active
                if not active and t in plans:
                    side,stop,target,hold = plans[t]
                    risk = side*(o-stop)
                    if target is None:
                        target = o+side*1.5*risk
                    if risk>0 and side*(target-o)>0:
                        active,entry,at,paid = True,o,t,0
                if not active:
                    continue
                price = fill(side,o,h,l,stop,target)
                # Settlement inside an exit candle is ambiguous. Include debits,
                # omit credits there; exact opening settlements precede new entry.
                for stamp,value in events[t]:
                    if (stamp>t or carried) and (stamp==t or price is None or side*value>0):
                        paid += side*value
                if price is None and t+BAR-at>=hold:
                    price = c
                if price is None:
                    continue
                month = datetime.fromtimestamp(at/1000,timezone.utc).strftime('%Y-%m')
                for cost in (8,15):
                    r = (side*(price-entry)-paid-cost*(price+entry)/10000)/risk
                    for period in (month,'ALL'):
                        outcomes[family,period,cost].append(r)
                active = False
            counts[family] += int(active)
    out = csv.writer(sys.stdout,lineterminator='\n')
    out.writerow('family,entry_month,cost,closed,closed_per_day,mean_net_R,win_pct,payoff,PF'.split(','))
    for (family,period,cost),v in sorted(outcomes.items()):
        wins,losses = [x for x in v if x>0],[-x for x in v if x<0]
        days = {'2025-05':31,'2025-06':30,'2025-07':31,'ALL':92}[period]
        out.writerow([family,period,cost,len(v),round(len(v)/days,3),round(mean(v),3),round(100*len(wins)/len(v),2),round(mean(wins)/mean(losses),3) if wins and losses else '',round(sum(wins)/sum(losses),3) if losses else ''])
    print('Censored',dict(counts),file=sys.stderr)


if __name__=='__main__':
    main()
