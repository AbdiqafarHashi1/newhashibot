"""Audit synchronized Binance one-minute quotes around the closest V1 miss."""
from argparse import ArgumentParser
from datetime import datetime, timezone
import gzip
from hashlib import sha256
import json
from pathlib import Path

from crypto_prop_2step_campaign import CAPITAL, SLIP, TAKER, iso
from crypto_prop_2step_data import HOUR, OUT, URL, checked_csv, retrieve_path, validated_rows


def market_day(symbol, kind, day):
    name = f'{symbol}-1m-{day}.zip'
    path = OUT/'near-miss'/kind/name
    path.parent.mkdir(parents=True, exist_ok=True)
    url = f'{URL.replace("/monthly","/daily")}/{kind}/{symbol}/1m/{name}'
    retrieve_path(path,url)
    rows,digest = checked_csv(path,url)
    values = {int(row[0])//1000: tuple(float(x) for x in row[1:5]) for row in rows}
    midnight = int(datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp())
    if list(values) != list(range(midnight, midnight+24*HOUR, 60)):
        raise ValueError(f'Invalid one-minute grid for {symbol} {kind} {day}')
    return values, dict(symbol=symbol,date=day,kind=kind,source=url,sha256=digest)


def liquidation(balance, inventory, price):
    value = balance
    for p in inventory:
        fill = price[p['symbol']]*(1-p['side']*SLIP)
        value += p['quantity']*(p['side']*(fill-p['entry'])-fill*TAKER)
    return value


def audit(receipt):
    case = next(c for c in receipt['results']['V1']['evaluation'] if iso(c['start'])[:10]=='2025-02-01')
    stage = 'PHASE_2'
    snapshot = case['detail']['stages'][stage]
    at = snapshot['peak_at']
    inventory = snapshot['open_at_peak']
    if not inventory or snapshot['peak_phase']!='c':
        raise ValueError('Unexpected pinned peak inventory')
    starts = [e for e in case['entries'] if e['stage']==stage and at-HOUR<=e['at']<at+2*HOUR]
    exits = [t for t in case['trades'] if t['stage']==stage and at-HOUR<t['closed']<at+2*HOUR]
    if len(starts)!=2 or len(exits)!=1 or exits[0]['reason']!='TARGET':
        raise ValueError('Expected exactly one historical bracket close and two admissions')
    start, end = at-HOUR, at+2*HOUR
    symbols = {e['symbol'] for e in starts} | {p['symbol'] for p in inventory}
    series, marks, manifests = {}, {}, []
    for symbol in sorted(symbols):
        day = iso(at)[:10]
        series[symbol], manifest = market_day(symbol,'klines',day)
        marks[symbol], mark_manifest = market_day(symbol,'markPriceKlines',day)
        manifests.extend((manifest,mark_manifest))
        funding, digest = validated_rows('fundingRate',symbol,day[:7])
        if any(start*1000<=int(row[0])<end*1000 for row in funding):
            raise ValueError('Unexpected settled funding in the selected interval')
        manifests.append(dict(symbol=symbol,month=day[:7],kind='fundingRate',sha256=digest))
    # Reverse the historical ADA target and opening fee to get the booked
    # balance immediately before the 13:00 orders. Minute exits then own cash.
    close = exits[0]
    quantity = close['quantity']
    exit_fee = close['exit']*quantity*TAKER
    entry_fee = close['entry']*quantity*TAKER
    delta = close['side']*(close['exit']-close['entry'])*quantity-exit_fee
    base = snapshot['peak_balance']-delta+entry_fee
    entry_at = {e['at']:e for e in starts}
    active = {p['symbol']:p for p in inventory}
    samples = []
    boundary_balance = None
    for t in range(start,end,60):
        if t==at:
            boundary_balance = base
            if abs(base-snapshot['peak_balance'])>1e-7 or set(active)!={p['symbol'] for p in inventory}:
                raise ValueError('Minute bracket accounting does not reconcile at the pinned peak')
        if t in entry_at:
            p = dict(entry_at[t])
            p['target'] = p['entry']+1.35*(p['entry']-p['stop'])
            if abs(p['entry']-series[p['symbol']][t][0]*(1+p['side']*SLIP))>1e-7:
                raise ValueError('Minute admission open differs from pinned fill geometry')
            base -= p['entry']*p['quantity']*TAKER
            active[p['symbol']] = p
        opened = liquidation(base,list(active.values()),{s:series[s][t][0] for s in active})
        favorable = {}
        adverse_marks = 0.
        for s, p in active.items():
            o,h,l,c = series[s][t]
            side = p['side']
            favorable[s] = side*min(side*(h if side>0 else l), side*p['target'])
            adverse_marks += p['quantity']*side*((marks[s][t][2] if side>0 else marks[s][t][1])-p['entry'])
        upper = liquidation(base,list(active.values()),favorable)
        mark_equity_lower_bound = base+adverse_marks
        events = []
        for s,p in list(active.items()):
            o,h,l,c = series[s][t]
            side = p['side']
            if side*((l if side>0 else h)-p['stop'])<=0:
                raw = o if side*(o-p['stop'])<=0 else p['stop']
                reason = 'STOP'
            elif side*((h if side>0 else l)-p['target'])>=0:
                raw,reason = p['target'],'TARGET'
            else:
                continue
            fill = raw*(1-side*SLIP)
            base += p['quantity']*(side*(fill-p['entry'])-fill*TAKER)
            del active[s]
            events.append(dict(symbol=s,reason=reason,fill=fill))
        closed = liquidation(base,list(active.values()),{s:series[s][t][3] for s in active})
        samples.append(dict(open_at=iso(t), executable_open=opened, executable_close=closed,
                            within_minute_upper_bound=upper,
                            mark_equity_lower_bound=mark_equity_lower_bound, bracket_events=events))
    target = CAPITAL*(1+receipt['profile']['eval_targets'][stage])
    return dict(cohort=iso(case['start']), stage=stage, pinned_hourly_peak=snapshot['liquidation_peak'],
                observations=samples, bracket_inventory=inventory, inputs=manifests,
                peak_at=iso(at), target=target, reconciled_pinned_balance=boundary_balance,
                max_trade_open_or_close=max((max(r['executable_open'],r['executable_close'])
                                             for r in samples),default=None),
                max_upper_bound=max((r['within_minute_upper_bound'] for r in samples),default=None),
                limitation='Minute opens/closes are Binance trade-price proxies. The upper bound sums favorable extremes and may have no synchronous executable fill. No provider quote book or fill depth.')


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('receipt',type=Path)
    parser.add_argument('output',type=Path)
    args=parser.parse_args()
    blob=args.receipt.read_bytes()
    payload=audit(json.loads(gzip.decompress(blob)))
    payload['source_receipt_sha256']=sha256(blob).hexdigest()
    args.output.write_text(json.dumps(payload,indent=2)+'\n')
    print({k:payload[k] for k in ('peak_at','target','max_trade_open_or_close','max_upper_bound')})


if __name__=='__main__':
    main()
