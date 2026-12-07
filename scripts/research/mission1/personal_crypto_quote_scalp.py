"""Executable-side research for a BTC order-book pullback scalp."""
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from hashlib import file_digest, sha256
import json
from pathlib import Path
from statistics import mean

from cross_venue_quotes import SECOND, midpoint, quote_grid, roundtrip

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'docs/research/personal-crypto-30pct-20261207'
VENUES = {'binance-futures': .0005, 'bybit': .00055}
DATES = ('2025-05-01', '2025-06-01', '2025-07-01')
SYMBOL = 'BTCUSDT'
NOTIONAL = 1000


def choose_side(window):
    origin, *recent = window
    if not origin or any(q is None for q in recent):
        return 0
    current = recent[-1]
    mid = midpoint(current)
    impulse = 10_000 * (mid / midpoint(origin) - 1)
    if abs(impulse) < 8 or 10_000 * (current[2] - current[3]) / mid > 2:
        return 0
    side = 1 if impulse > 0 else -1
    pullback = side * 10_000 * (1 - mid / midpoint(recent[0]))
    pressure = side * mean((q[4] - q[1]) / (q[4] + q[1]) for q in recent[1:])
    return side if 2 <= pullback <= 8 and pressure >= .26 else 0


def executable_exits(feed, entered, entry, side, stop):
    entry_price = entry[2] if side == 1 else entry[3]
    for t in range(entered + SECOND, stop + SECOND, SECOND):
        current = feed.get(t)
        if t == stop:
            return t, 'TIMEOUT'
        if current:
            exit_price = current[3] if side == 1 else current[2]
            move = side * 10_000 * (exit_price / entry_price - 1)
            if move >= 24 or move <= -12:
                return t, 'TARGET' if move >= 24 else 'STOP'


def replay(feed, start, end, fee, extra_slip):
    outcomes, counts = [], Counter()
    next_entry = start
    for now in range(start + 60 * SECOND, end - 133 * SECOND, 5 * SECOND):
        if now < next_entry:
            continue
        side = choose_side([feed[now - 60 * SECOND], *[feed[now - i * SECOND] for i in range(5, -1, -1)]])
        if not side:
            continue
        counts['triggers'] += 1
        entered = now + SECOND
        entry = feed[entered]
        if not entry or entry[0] <= now or (entry[1] * entry[2] if side == 1 else entry[3] * entry[4]) < NOTIONAL:
            counts['entry_unavailable'] += 1
            continue
        counts['entries'] += 1
        requested, reason = executable_exits(feed, entered, entry, side, entered + 120 * SECOND)
        for when in range(requested + SECOND, requested + 11 * SECOND, SECOND):
            closing = feed.get(when)
            res = roundtrip(entry, closing, side, NOTIONAL, fee, extra_slip) if closing and closing[0] > requested else None
            if res is not None:
                outcomes.append({'at': now, 'exit_at': when, 'side': side, 'reason': reason, **res})
                next_entry = when
                counts[reason.lower()] += 1
                break
        else:
            counts['unresolved_exit'] += 1
            break
    return dict(counts), outcomes


def read_sample(item):
    venue, date, digest = item
    src = ROOT / '.tmp/m1-dec7-quotes' / f'{venue}-{date}-{SYMBOL}.csv.gz'
    with src.open('rb') as stream:
        observed = file_digest(stream, 'sha256').hexdigest()
    if observed != digest:
        raise ValueError(f'Archive hash changed for {venue}/{date}: {observed}')
    start = int(datetime.fromisoformat(date).replace(tzinfo=timezone.utc).timestamp()) * SECOND
    end = start + 86_400 * SECOND
    feed = dict(quote_grid(src, venue, SYMBOL, start, end, range(start, end, SECOND), SECOND))
    return f'{venue}/{date}', {
        'sha256': observed, 'fresh_seconds': sum(bool(q) for q in feed.values()),
        'scenarios': {str(bps): dict(zip(('counts', 'trades'),
                                        replay(feed, start, end, VENUES[venue], bps / 10_000)))
                      for bps in (1, 3)},
    }


def main():
    manifest = ROOT / 'docs/research/personal-crypto-cost-calibration-20261205/quotes.json'
    hashes = json.loads(manifest.read_bytes())['book_samples']
    jobs = [(v, d, hashes[f'{v}/{d}/{SYMBOL}']['sha256']) for v in VENUES for d in DATES]
    with ProcessPoolExecutor(max_workers=3) as pool:
        data = dict(pool.map(read_sample, jobs))
    for v in data.values():
        for scenario in v['scenarios'].values():
            trades = scenario['trades']
            scenario['mean_net_bps'] = mean(t['net_bps'] for t in trades) if trades else None
            scenario['net_cash_at_1000_notional'] = sum(t['net_bps'] for t in trades) / 10
    (OUT / 'quote-scalp.json').write_text(json.dumps({
        'samples': data, 'protocol_sha256': sha256((OUT / 'PROTOCOL.md').read_bytes()).hexdigest(),
        'script_sha256': sha256(Path(__file__).read_bytes()).hexdigest(),
    }, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
