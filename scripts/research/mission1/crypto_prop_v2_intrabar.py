"""Audit synchronized Binance one-minute quotes around the closest V1 miss."""
from argparse import ArgumentParser
from datetime import datetime, timezone
import gzip
from hashlib import sha256
import json
from pathlib import Path

from crypto_prop_2step_campaign import CAPITAL, SLIP, TAKER, iso
from crypto_prop_2step_data import HOUR, OUT, URL, checked_csv, retrieve_path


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
    charge_safe = []
    for t in range(at-2*HOUR,at+2*HOUR,HOUR):
        # Reverse the close observation only through hours with unchanged
        # inventory and balance. Skip any recorded execution or funding event.
        lo, hi = sorted((t,at))
        if any(lo<=e['at']<=hi for e in case['entries'] if e['stage']==stage):
            continue
        if any(lo<tr['closed']<=hi for tr in case['trades'] if tr['stage']==stage):
            continue
        funding_symbols = {p['symbol'] for p in inventory}
        if funding_symbols-{'BTCUSDT','ETHUSDT'} or any(ts%(8*HOUR)==0 for ts in range(lo,hi+HOUR,HOUR)):
            continue
        charge_safe.append(t)
    series, marks, manifests = {}, {}, []
    for p in inventory:
        symbol = p['symbol']
        day = iso(at)[:10]
        series[symbol], manifest = market_day(symbol,'klines',day)
        marks[symbol], mark_manifest = market_day(symbol,'markPriceKlines',day)
        manifests.extend((manifest,mark_manifest))
    base = snapshot['peak_balance']
    samples = []
    for t in range(at-2*HOUR,at+2*HOUR,60):
        if t//HOUR*HOUR not in charge_safe:
            continue
        quotes = {p['symbol']: series[p['symbol']][t] for p in inventory}
        opened = liquidation(base,inventory,{s:b[0] for s,b in quotes.items()})
        closed = liquidation(base,inventory,{s:b[3] for s,b in quotes.items()})
        upper = liquidation(base,inventory,{p['symbol']:quotes[p['symbol']][1 if p['side']>0 else 2] for p in inventory})
        value = base+sum(
            p['quantity']*p['side']*(marks[p['symbol']][t][0]-p['entry'])
            for p in inventory)
        stop_or_target_touched = any(
            p['side']*(quotes[p['symbol']][2 if p['side']>0 else 1]-p['stop'])<=0
            or (p['target'] is not None and p['side']*(quotes[p['symbol']][1 if p['side']>0 else 2]-p['target'])>=0)
            for p in inventory)
        samples.append(dict(open_at=iso(t), executable_open=opened, executable_close=closed,
                            mark_open=value, within_minute_upper_bound=upper,
                            resting_order_touched=stop_or_target_touched))
        if stop_or_target_touched:
            break
    target = CAPITAL*(1+receipt['profile']['eval_targets'][stage])
    return dict(cohort=iso(case['start']), stage=stage, pinned_hourly_peak=snapshot['liquidation_peak'],
                observations=samples, bracket_inventory=inventory, inputs=manifests,
                peak_at=iso(at), target=target,
                max_trade_open_or_close=max((max(r['executable_open'],r['executable_close'])
                                             for r in samples if not r['resting_order_touched']),default=None),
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
