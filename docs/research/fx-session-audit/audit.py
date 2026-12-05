"""Run with Python 3.11+ and system IANA timezone data."""
import calendar
import gzip
import hashlib
import json
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from statistics import mean
from zoneinfo import ZoneInfo

here = Path(__file__).resolve().parent
source = here.parent / 'mission1-forex-20261203'
ny = ZoneInfo('America/New_York')
tokyo = ZoneInfo('Asia/Tokyo')
holidays = {date(2026, 2, 11), date(2026, 2, 23), date(2026, 3, 20)}
day = timedelta(days=1)
bars = {}
hashes = {}
rollover = []
trades = []
counts = defaultdict(list)
for month in (2, 3):
    stem = source / 'data' / f'USDJPY-5m-2026-{month:02}'
    raw = gzip.decompress(stem.with_suffix('.json.gz').read_bytes())
    manifest = json.loads(stem.with_suffix('.manifest.json').read_text())
    digest = hashlib.sha256(raw).hexdigest()
    assert digest == manifest['rowsSha256']
    hashes[stem.name] = digest
    for row in json.loads(raw):
        stamp = datetime.fromisoformat(row['open_time'])
        assert stamp not in bars and row['timeframe'] == '5m'
        bars[stamp] = row

    last = calendar.monthrange(2026, month)[1]
    events = set()
    for index in (5, 10, 15, 20, 25, last):
        event = date(2026, month, index)
        while event.weekday() >= 5 or event in holidays:
            event -= day
        events.add(event)
    for index in range(1, last + 1):
        d = date(2026, month, index)
        if d >= date(2026, 2, 9) and d.weekday() < 4:
            start = datetime.combine(d, time(17), ny)
            rollover.append({'utc': start.astimezone(timezone.utc).isoformat(),
                             'observed_quote_counts': [bars.get(start + timedelta(minutes=m), {}).get('volume', 0) for m in (0, 5)]})
        if d.weekday() >= 5 or d in holidays:
            continue
        start = datetime.combine(d, time(9, 55), tokyo)
        grid = [start + timedelta(minutes=m) for m in range(0, 26, 5)]
        group = 'settlement' if d in events else 'ordinary'
        if any(t not in bars for t in grid):
            trades.append({'date': str(d), 'group': group, 'missing': [t.isoformat() for t in grid if t not in bars]})
            continue
        cover = bars[grid[-1]]['ask_open']
        for delay in (0, 5, 15):
            bid = bars[grid[delay // 5]]['open']
            gross = 10000 * (bid - cover) / bid
            trades.append(dict(date=str(d), group=group, delay=delay, bid=bid, ask=cover,
                               base=gross-1.7, stress=gross-4))
            for period in (str(d)[:7], 'combined'):
                counts[f'{period}/{group}/{delay}'].append(gross)
summary = {k: dict(n=len(v), base=mean(v)-1.7, stress=mean(v)-4) for k, v in sorted(counts.items())}
original = json.loads((source / 'rollover-diagnostic.json').read_text())
h1 = next(x for x in original['evidence'] if x['symbol'] == 'USDJPY' and x['minutes'] == 60)
for loss in h1['losses']:
    for stamp in loss['missing_unscheduled_slots']:
        assert datetime.fromisoformat(stamp) not in bars
assert len(rollover) == 30
assert all(summary[f'combined/settlement/{m}']['n'] == 12 for m in (0, 5, 15))
output = dict(input_hashes=hashes, rollover=rollover, rejected_hours=h1['losses'], summary=summary, trades=trades)
(here / 'receipt.json').write_text(json.dumps(output, indent=2) + '\n')
