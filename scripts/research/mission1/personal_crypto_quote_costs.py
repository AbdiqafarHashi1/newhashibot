"""Calibrate observable spread and short-delay touch costs, without placing orders."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
from math import ceil
from pathlib import Path
from statistics import median

from cross_venue_quotes import quote_grid, midpoint, SECOND
from crypto_development import ROOT

OUT = ROOT / 'docs/research/personal-crypto-cost-calibration-20261205'
VENUES = ('binance-futures','bybit')
SYMBOLS = ('BTCUSDT','ETHUSDT')
DATES = ('2025-05-01','2025-06-01','2025-07-01')
LAGS = (250_000,1_000_000)
NOTIONAL = 1000


def summarize(values):
    if not values:
        raise ValueError('No valid quote observations')
    values = sorted(values)
    return {
        'observations':len(values),'median_bps':round(median(values),6),
        **{f'p{label}_bps':round(values[max(0,ceil(p*len(values))-1)],6)
           for label,p in [('95',.95),('99',.99),('99_9',.999)]},
        'above_10_bps':sum(v>10 for v in values),
    }


def observations(initial, later, notional=NOTIONAL):
    origin = midpoint(initial)
    _, ask_size, ask, bid, bid_size = later
    buy = 10_000*(ask/origin-1) if ask_size*ask>=notional else None
    sell = 10_000*(1-bid/origin) if bid_size*bid>=notional else None
    return [v for v in (buy,sell) if v is not None]


def read_one(args):
    directory, venue, date, symbol = args
    file = directory/f'{venue}-{date}-{symbol}.csv.gz'
    begin = int(datetime.fromisoformat(date).replace(tzinfo=timezone.utc).timestamp())*SECOND
    end = begin+86400*SECOND
    anchors = range(begin+60*SECOND,end,60*SECOND)
    times = sorted({t+lag for t in anchors for lag in (0,*LAGS)})
    quotes = dict(quote_grid(file,venue,symbol,begin,end,times,SECOND))
    costs = {lag:[] for lag in LAGS}
    width = []
    missing = {lag:0 for lag in LAGS}
    for at in anchors:
        initial = quotes[at]
        if initial:
            width.append(10_000*(initial[2]-initial[3])/midpoint(initial))
        for lag in LAGS:
            later = quotes[at+lag]
            values = observations(initial,later) if initial and later else []
            costs[lag].extend(values)
            missing[lag] += 2-len(values)
    with file.open('rb') as stream:
        digest = hashlib.file_digest(stream,'sha256').hexdigest()
    return venue, date, symbol, digest, width, costs, missing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    args = parser.parse_args()
    samples = {}
    pooled = {venue:{lag:[] for lag in LAGS} for venue in VENUES}
    with ProcessPoolExecutor(max_workers=4) as pool:
        jobs = [(args.directory,venue,date,symbol) for venue in VENUES for date in DATES for symbol in SYMBOLS]
        for venue,date,symbol,digest,width,costs,missing in pool.map(read_one,jobs):
            samples[f'{venue}/{date}/{symbol}'] = {
                'sha256':digest,'spread':summarize(width),
                'elapsed':{str(lag):{**summarize(costs[lag]),'stale_or_shallow_sides':missing[lag]} for lag in LAGS},
            }
            for lag in LAGS:
                pooled[venue][lag].extend(costs[lag])
    by_venue = {}
    for venue, scope in pooled.items():
        stats = {str(lag):summarize(items) for lag,items in scope.items()}
        one_second = stats['1000000']
        by_venue[venue] = {'elapsed': stats,'reserve_bps_per_side': {
            'ordinary':max(1,ceil(one_second['p95_bps'])),'tail':max(3,ceil(one_second['p99_bps'])),
        }}
    payload = {'notional':NOTIONAL,'book_samples':samples,'venue_summary':by_venue}
    (OUT/'quotes.json').write_text(json.dumps(payload,indent=2)+'\n')


if __name__=='__main__':
    main()
