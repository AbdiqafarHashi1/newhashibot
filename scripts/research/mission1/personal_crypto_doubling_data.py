"""Prepare exact Binance transfer windows from verified public archives."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import csv
from hashlib import sha256
from io import BytesIO, TextIOWrapper
import json
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

from personal_crypto_two_slots import ROOT, SYMBOLS, H, Q, load
from crypto_prop_idea import D
from prepare_crypto_validation import aggregate

BASE = 'https://data.binance.vision/data/futures/um/monthly'
CACHE = ROOT / '.tmp/personal-crypto-doubling'
WINDOWS = {
    'TRANSFER_2025': ('2025-08', ('2025-08', '2025-09', '2025-10'), ()),
    'TRANSFER_2026': ('2026-04', ('2026-04', '2026-05', '2026-06'), ('2026-02', '2026-03')),
}


def stamp(month):
    return int(datetime.strptime(month, '%Y-%m').replace(tzinfo=timezone.utc).timestamp() * 1000)


def fetch(url, path):
    if path.exists():
        return path.read_bytes()
    with urlopen(url, timeout=25) as response:
        raw = response.read(2_000_001)
    if len(raw) > 2_000_000:
        raise ValueError(f'Archive exceeds size limit: {url}')
    path.write_bytes(raw)
    return raw


def archive(job):
    symbol, kind, month = job
    name = f'{symbol}-{kind}-{month}'
    section = f'fundingRate/{symbol}' if kind == 'fundingRate' else f'klines/{symbol}/{kind}'
    url = f'{BASE}/{section}/{name}.zip'
    path = CACHE / f'{name}.zip'
    raw = fetch(url, path)
    digest = sha256(raw).hexdigest()
    if digest != fetch(url + '.CHECKSUM', CACHE / f'{name}.zip.CHECKSUM').decode().split()[0]:
        raise ValueError(f'Official archive hash mismatch: {name}')
    with ZipFile(BytesIO(raw)) as zipped:
        if zipped.namelist() != [name + '.csv']:
            raise ValueError(f'Unexpected archive member: {name}')
        with TextIOWrapper(zipped.open(name + '.csv')) as member:
            rows = list(csv.reader(member))
    if kind == 'fundingRate':
        if rows[0] != ['calc_time', 'funding_interval_hours', 'last_funding_rate']:
            raise ValueError(f'Unexpected funding schema: {name}')
        records = [dict(fundingTime=int(t), fundingRate=float(rate), interval_hours=int(interval))
                   for t, interval, rate in rows[1:]]
        times = [row['fundingTime'] for row in records]
        if not times or any(b <= a or b-a > D for a, b in zip(times, times[1:])):
            raise ValueError(f'Invalid funding coverage: {name}')
    else:
        if rows[0][0] == 'open_time':
            rows = rows[1:]
        records = [dict(t=int(r[0]), o=float(r[1]), h=float(r[2]), l=float(r[3]), c=float(r[4]),
                        v=float(r[5]), qv=float(r[7]), n=int(r[8]), tb=float(r[9]), tq=float(r[10])) for r in rows]
    return records, dict(url=url, sha256=digest, rows=len(records))


def require_grid(rows, start, end, width):
    if [row['t'] for row in rows] != list(range(start, end, width)):
        raise ValueError(f'Incomplete candle grid between {start} and {end}')


def transfer(window, development):
    month, months, warmup_months = WINDOWS[window]
    start, end = stamp(month), stamp(month) + 90 * D
    jobs = [(symbol, kind, m) for symbol in SYMBOLS
            for kind, span in (('15m', months), ('fundingRate', months), ('4h', warmup_months))
            for m in span]
    CACHE.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=8) as pool:
        inputs = dict(zip(jobs, pool.map(archive, jobs)))
    frames, funding = {}, {}
    for symbol in SYMBOLS:
        quarter = [r for m in months for r in inputs[symbol, '15m', m][0] if start <= r['t'] < end]
        require_grid(quarter, start, end, Q)
        if warmup_months:
            warmup = [r for m in warmup_months for r in inputs[symbol, '4h', m][0]]
            prior = []
        else:
            prior = development['frames'][symbol]['15m'][-62 * D // Q:]
            warmup = aggregate(prior, '15m', '4h')
        require_grid(warmup, warmup[0]['t'], start, 4 * H)
        if len(warmup) < 199:
            raise ValueError('Insufficient 4H warmup')
        frames[symbol] = {'15m': prior[-32:] + quarter, '4h': warmup + aggregate(quarter, '15m', '4h')}
        rates = [r for m in months for r in inputs[symbol, 'fundingRate', m][0] if start <= r['fundingTime'] < end]
        times = [r['fundingTime'] for r in rates]
        if not times or times[0] - start > D or end - times[-1] > D or any(
            b <= a or b-a > D for a, b in zip(times, times[1:])
        ):
            raise ValueError(f'Incomplete funding series: {symbol}')
        funding[symbol] = rates
    data = dict(start=start, end=end, frames=frames, funding=funding, specs=development['specs'],
                prices={s: dict(timeframe='15m', rows=f['15m']) for s, f in frames.items()})
    return data, [metadata for _, metadata in inputs.values()]


if __name__ == '__main__':
    development, _, _ = load('HISTORY')
    for name in WINDOWS:
        data, manifests = transfer(name, development)
        (CACHE / f'{name}.json').write_text(json.dumps(data, separators=(',', ':')))
        (CACHE / f'{name}-sources.json').write_text(json.dumps(manifests, indent=2) + '\n')
        print(f'{name} prepared from {len(manifests)} verified archives', flush=True)
