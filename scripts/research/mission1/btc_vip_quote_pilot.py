"""Match six native candle decisions to one recorder-time quote day, without network."""
import argparse
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path

DAY = 1756684800000000  # Sep 1 UTC in microseconds
SECOND = 1000000
DELAYS = (0, 5, 15)


def match(candidate, delay, quotes):
    """quotes are validated (record time, bid, ask, bid size, ask size) after decision."""
    start = candidate['at'] * 1000
    arrival = start + delay * 60 * SECOND
    last = start
    buy = candidate['side'] == 'buy'
    entry, stop, target = (candidate[k] for k in ('entry', 'stop', 'target'))
    if not (0 < stop < entry < target if buy else 0 < target < entry < stop):
        raise ValueError('invalid proposal geometry')
    for t, bid, ask, bid_size, ask_size in quotes:
        if t < start:
            continue
        if t - last > SECOND:
            return {'status': 'censored_gap', 'after_us': last}
        last = t
        barrier = bid if buy else ask
        if t < arrival:
            if (barrier <= stop or barrier >= target) if buy else (barrier >= stop or barrier <= target):
                return {'status': 'barrier_before_arrival', 'at_us': t}
            continue
        px, qty = (ask, ask_size) if buy else (bid, bid_size)
        deviation = (1 if buy else -1) * (px / entry - 1) * 10000
        if (barrier <= stop or barrier >= target) if buy else (barrier >= stop or barrier <= target):
            status = 'outside_live_geometry'
        elif deviation > 0:
            status = 'entry_not_marketable'
        elif px * qty < 1000:
            status = 'insufficient_displayed_size'
        else:
            status = 'marketable_snapshot'
        return dict(status=status, at_us=t, bid=bid, ask=ask, side_price=px,
                    displayed_base_qty=qty, adverse_vs_reference_bps=deviation)
    return {'status': 'censored_end'}


def replay(source, path):
    decisions = source['decisions']
    expected = [(DAY // 1000) + i * 14400000 for i in range(6)]
    if (source['id'] != 'crypto.launch-trend-pullback-48-1.5-5' or
        source['market'] != 'binance-futures' or source['symbol'] != 'BTCUSDT' or
        [d['at'] for d in decisions] != expected or any(d['side'] not in (None,'buy','sell') for d in decisions)):
        raise ValueError('source outside protocol')
    if path.stat().st_size != 18893471:
        raise ValueError('incomplete or different quote archive')
    with path.open('rb') as f:
        digest = hashlib.file_digest(f, 'sha256').hexdigest()
    groups = [[] for _ in decisions]
    total = rejected = 0
    first = previous = None
    with gzip.open(path, 'rt', newline='') as f:
        for row in csv.DictReader(f):
            total += 1
            if row['exchange'] != 'binance-futures' or row['symbol'] != 'BTCUSDT':
                raise ValueError('wrong quote source')
            t, exchange = int(row['local_timestamp']), int(row['timestamp'])
            if previous is not None and t < previous:
                raise ValueError('nonmonotone recorder clock')
            previous = t
            if first is None:
                first = t
            book = [float(row[k]) for k in ('bid_price','ask_price','bid_amount','ask_amount')]
            if not all(math.isfinite(x) and x > 0 for x in book) or book[0] >= book[1] or not 0 <= t-exchange <= SECOND:
                rejected += 1
                continue
            i, offset = divmod(t-DAY, 14400 * SECOND)
            if 0 <= i < 6 and decisions[i]['side'] and offset <= 901 * SECOND:
                groups[i].append((t, *book))
    if first is None or previous < DAY or first >= DAY+86400*SECOND:
        raise ValueError('archive outside study day')
    from collections import Counter
    counts = {d: Counter() for d in DELAYS}
    records = []
    for s, quotes in zip(decisions, groups):
        arms = {}
        if s['side']:
            for d in DELAYS:
                arms[d] = match(s, d, quotes)
                counts[d][arms[d]['status']] += 1
        records.append(dict(source=s, arrivals=arms))
    return dict(quote_sha256=digest, klines_sha256=source['klines_sha256'], quote_rows=total,
                invalid_or_stale=rejected, first_recorder_us=first,last_recorder_us=previous,
                source_closes=6, proposals=sum(bool(s['side']) for s in decisions), counts=counts,
                decisions=records, exits='not evaluated; beyond-day outcomes censored')


if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('source',type=Path)
    parser.add_argument('quotes',type=Path)
    args=parser.parse_args()
    print(json.dumps(replay(json.loads(args.source.read_text()),args.quotes),indent=2,allow_nan=False))
