"""Bounded lead-lag feasibility on synchronized observed top-of-book quotes."""
from collections import Counter
import csv
from datetime import datetime, timezone
import gzip
import hashlib
import json
import math
from pathlib import Path
from statistics import mean

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / '.tmp/m1-e-quotes'
OUT = ROOT / 'docs/research/mission1-commercial-e-20261203'
VENUES = ('binance-futures', 'bybit')
SECOND = 1_000_000


def quote_grid(path, venue, symbol, start, end, times, maximum_age):
    """Sample as-of collector receipt time, never consume a future observation."""
    with gzip.open(path, 'rt', newline='') as stream:
        rows = csv.reader(stream)
        header = next(rows)
        expected = ['exchange', 'symbol', 'timestamp', 'local_timestamp',
                    'ask_amount', 'ask_price', 'bid_price', 'bid_amount']
        if header != expected:
            raise ValueError(f'Unexpected quote schema: {header}')
        previous = start
        current = None
        row = next(rows, None)
        for at in times:
            while row is not None and int(row[3]) <= at:
                recorded = int(row[3])
                if row[0] != venue or row[1] != symbol or not previous <= recorded < end:
                    raise ValueError(f'Bad quote identity or collector chronology: {row[:4]}')
                previous = recorded
                try:
                    ask_size, ask, bid, bid_size = map(float, row[4:])
                    if all(map(math.isfinite, (ask_size, ask, bid, bid_size))) and (
                        0 < bid <= ask and min(ask_size, bid_size) > 0
                    ):
                        current = (recorded, ask_size, ask, bid, bid_size)
                    else:
                        current = None
                except ValueError:
                    current = None
                row = next(rows, None)
            if current is not None and at - current[0] <= maximum_age:
                yield at, current
            else:
                yield at, None


def midpoint(quote):
    return (quote[2] + quote[3]) / 2


def roundtrip(entry, exit_, side, notional, fee, extra_slippage):
    entry_size, entry_price = (entry[1], entry[2]) if side == 1 else (entry[4], entry[3])
    exit_size, exit_price = (exit_[4], exit_[3]) if side == 1 else (exit_[1], exit_[2])
    entry_price *= 1 + side * extra_slippage
    exit_price *= 1 - side * extra_slippage
    quantity = notional / entry_price
    if min(entry_size, exit_size) < quantity:
        return None
    gross = side * (exit_price - entry_price) / entry_price
    net = gross - fee * (1 + exit_price / entry_price)
    return dict(gross_bps=10_000 * gross, net_bps=10_000 * net)


def screen():
    protocol = json.loads((OUT / 'cross-venue-protocol.json').read_bytes())
    date = datetime.fromisoformat(protocol['date_utc']).replace(tzinfo=timezone.utc)
    start = int(date.timestamp()) * SECOND
    end = start + 86_400 * SECOND
    paths = {venue: DATA / f'{venue}.csv.gz' for venue in VENUES}
    max_age = protocol['freshness_ms'] * 1_000
    grid = range(start, end, SECOND)
    feed = {
        venue: dict(quote_grid(path, venue, protocol['symbol'], start, end, grid, max_age))
        for venue, path in paths.items()
    }
    events, coverage = [], Counter()
    last_event = start - 30 * SECOND
    for at in range(start + 2 * SECOND, end - 31 * SECOND, SECOND):
        then = at - 2 * SECOND
        snapshots = [feed[venue][time] for venue in VENUES for time in (at, then)]
        if any(quote is None for quote in snapshots):
            coverage['stale_or_missing_pair'] += 1
            continue
        coverage['fresh_paired_seconds'] += 1
        leader, leader_previous, lagger, lagger_previous = snapshots
        leader_move = (midpoint(leader) / midpoint(leader_previous) - 1) * 10_000
        lagger_move = (midpoint(lagger) / midpoint(lagger_previous) - 1) * 10_000
        side = 1 if leader_move > 0 else -1
        if abs(leader_move) < 5 or side * (leader_move - lagger_move) < 5:
            continue
        coverage['trigger_before_nonoverlap'] += 1
        if at - last_event < 30 * SECOND:
            continue
        events.append(dict(at_us=at, side=side, leader_move_bps=leader_move,
                           lagger_move_bps=lagger_move))
        last_event = at

    requested = {
        e['at_us'] + 1_000 * latency + seconds * SECOND
        for e in events for latency in protocol['latency_ms']
        for seconds in (0, *protocol['horizons_seconds'])
    }
    executions = dict(quote_grid(
        paths['bybit'], 'bybit', protocol['symbol'], start, end, sorted(requested), max_age
    ))
    metrics = {}
    for latency in protocol['latency_ms']:
        extra = protocol['extra_stress_slippage_bps_per_side'] / 10_000 if latency == 500 else 0
        for seconds in protocol['horizons_seconds']:
            key = f'{latency}ms/{seconds}s'
            results, rejected = [], Counter()
            for event in events:
                at = event['at_us']
                entry_at = at + 1_000 * latency
                entry = executions[entry_at]
                exit_ = executions[entry_at + seconds * SECOND]
                if entry is None or exit_ is None or entry[0] <= at or exit_[0] <= entry_at:
                    rejected['stale_or_missing_execution_quote'] += 1
                    continue
                outcome = roundtrip(
                    entry, exit_, event['side'], protocol['notional_usd'],
                    protocol['fee_bps_per_side'] / 10_000, extra,
                )
                if outcome is None:
                    rejected['insufficient_top_level_size'] += 1
                    continue
                event.setdefault('outcomes', {})[key] = outcome
                results.append(outcome)
            metrics[key] = dict(
                matched=len(results), rejected=rejected,
                mean_gross_bps=mean(x['gross_bps'] for x in results) if results else None,
                mean_net_bps=mean(x['net_bps'] for x in results) if results else None,
                positive_net=sum(x['net_bps'] > 0 for x in results),
            )
    archives = {}
    for venue, path in paths.items():
        with path.open('rb') as stream:
            archives[venue] = dict(bytes=path.stat().st_size, sha256=hashlib.file_digest(stream, 'sha256').hexdigest())
    result = dict(protocol=protocol, archives=archives, coverage=coverage, events=len(events), metrics=metrics)
    (OUT / 'cross-venue-summary.json').write_text(json.dumps(result, indent=2) + '\n')
    (OUT / 'cross-venue-events.json.gz').write_bytes(
        gzip.compress(json.dumps(events, separators=(',', ':')).encode(), mtime=0)
    )
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    screen()
