"""Checksum-verified Binance USD-M trade, mark and funding histories."""
import csv
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile

import numpy as np

from crypto_prop_2step_data import URL, epoch, monthly_end, retrieve_path

STEP = 900
DAY = 86400
SYMBOLS = ('BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'DOGEUSDT')
MONTHS = ('2023-10', '2023-11', '2023-12') + tuple(
    f'{year}-{month:02}' for year, months in ((2024, 12), (2025, 12), (2026, 11))
    for month in range(1, months + 1)
)
KINDS = ('klines', 'markPriceKlines', 'fundingRate')
ROOT = Path(__file__).resolve().parents[3]
FIRST = epoch(MONTHS[0] + '-01')
END = monthly_end(MONTHS[-1])


def path_and_url(cache, kind, symbol, period, daily=False, interval='15m'):
    funding = kind == 'fundingRate'
    lane = 'fundingRate' if funding else interval
    name = f'{symbol}-{lane}-{period}.zip'
    base = URL.replace('/monthly', '/daily') if daily else URL
    middle = '' if funding else f'{interval}/'
    return cache / kind / name, f'{base}/{kind}/{symbol}/{middle}{name}'


def archive_rows(cache, kind, symbol, period, allow_download, daily=False, interval='15m'):
    path, url = path_and_url(cache, kind, symbol, period, daily, interval)
    if allow_download:
        path.parent.mkdir(parents=True, exist_ok=True)
        retrieve_path(path, url)
    digest = path.with_suffix('.sha256').read_text().strip()
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f'Checksum mismatch for {path}')
    with ZipFile(path) as zipped:
        names = zipped.namelist()
        if len(names) != 1 or not names[0].endswith('.csv'):
            raise ValueError(f'Unexpected archive entries for {path}')
        rows = list(csv.reader(zipped.read(names[0]).decode().splitlines()))
    if rows and not rows[0][0].isdigit():
        rows.pop(0)
    receipt = dict(kind=kind, symbol=symbol, period=period,
                   interval=('event' if kind=='fundingRate' else interval), rows=len(rows), url=url, sha256=digest)
    return rows, receipt


def load_month(cache, funding_cache, job, allow_download):
    kind, symbol, month = job
    source = funding_cache if kind == 'fundingRate' else cache
    rows, receipt = archive_rows(source, kind, symbol, month, allow_download)
    manifests = [receipt]
    if kind == 'fundingRate':
        return [(int(row[0]) / 1000, float(row[1]), float(row[2])) for row in rows], manifests
    start = epoch(month + '-01')
    wanted = set(range(start, monthly_end(month), STEP))
    received = {int(row[0]) // 1000 for row in rows}
    missing = wanted - received
    if missing:
        dates = sorted({datetime.fromtimestamp(at, timezone.utc).date().isoformat() for at in missing})
        for date in dates:
            supplement, manifest = archive_rows(source, kind, symbol, date, allow_download, daily=True)
            rows.extend(row for row in supplement if int(row[0]) // 1000 in missing)
            manifests.append(manifest)
        missing = wanted - {int(row[0]) // 1000 for row in rows}
        if missing and kind == 'markPriceKlines':
            rows, extra = fill_missing_marks(cache, funding_cache, symbol, month, rows, missing, allow_download)
            manifests.extend(extra)
        rows.sort(key=lambda row: int(row[0]))
    times = [int(row[0]) for row in rows]
    expected = range(start * 1000, monthly_end(month) * 1000, STEP * 1000)
    if times != list(expected) or any(int(row[6]) != t + STEP * 1000 - 1 for row, t in zip(rows, times)):
        raise ValueError(f'Incomplete or misaligned {kind} 15m bars for {symbol} {month}')
    prices = np.array([row[1:6] for row in rows], dtype=float)
    o, h, l, c, v = prices.T
    if not np.all(np.isfinite(prices) & (prices >= 0)) or not np.all(
        (l > 0) & (l <= np.minimum(o, c)) & (np.maximum(o, c) <= h) & (v >= 0)
    ):
        raise ValueError(f'Invalid OHLCV for {symbol} {month}')
    return prices, manifests



def fill_missing_marks(cache, hourly_cache, symbol, month, rows, missing, allow_download):
    """Prefer actual 5m values. For true gaps, record a bounded missing quarter."""
    kind = 'markPriceKlines'
    manifest = []
    dates = sorted({datetime.fromtimestamp(at, timezone.utc).date().isoformat() for at in missing})
    shorter = {}
    for date in dates:
        candles, receipt = archive_rows(cache, kind, symbol, date, allow_download, daily=True, interval='5m')
        shorter.update({int(row[0]) // 1000: row for row in candles})
        manifest.append(receipt)
    known = {int(row[0]) // 1000: row for row in rows}
    unresolved = []
    for at in sorted(missing):
        subbars = [shorter.get(at+offset) for offset in (0,300,600)]
        if any(row is None for row in subbars):
            unresolved.append(at)
            continue
        known[at] = combine_mark(at, subbars[0][1], subbars[-1][4], subbars)
    if unresolved:
        hours, receipt = archive_rows(hourly_cache, kind, symbol, month, allow_download, interval='1h')
        manifest.append(receipt)
        envelopes = {int(row[0]) // 1000: row for row in hours}
        for at in unresolved:
            before = max((t for t in known if t < at), default=None)
            after = min((t for t in known if t > at), default=None)
            hourly = envelopes.get(at // 3600 * 3600)
            if hourly is None or before is None or after is None:
                raise ValueError(f'Cannot bound missing mark for {symbol} at {at}')
            opening, closing = known[before][4], known[after][1]
            known[at] = combine_mark(at, opening, closing, [hourly])
        manifest.append(dict(kind='bounded_mark_gap',symbol=symbol,period=month,timestamps=unresolved))
    return list(known.values()), manifest


def combine_mark(at, opening, closing, candles):
    high = max(float(opening), float(closing), *(float(row[2]) for row in candles))
    low = min(float(opening), float(closing), *(float(row[3]) for row in candles))
    return [str(at*1000), opening, high, low, closing, '0', str((at+STEP)*1000-1)]


def load(cache, funding_cache, allow_download=False):
    jobs = [(kind, symbol, month) for symbol in SYMBOLS for kind in KINDS for month in MONTHS]
    batches = {(symbol, kind): [] for symbol in SYMBOLS for kind in KINDS}
    manifests = []
    with ThreadPoolExecutor(max_workers=16) as pool:
        results = pool.map(lambda job: load_month(cache, funding_cache, job, allow_download), jobs)
        for number, ((kind, symbol, _), (values, receipts)) in enumerate(zip(jobs, results), 1):
            batches[symbol, kind].append(values)
            manifests.extend(receipts)
            if allow_download and number % 60 == 0:
                print(f'Validated {number}/{len(jobs)} monthly data files', flush=True)
    data = {}
    for symbol in SYMBOLS:
        funding = {}
        previous_index, previous_interval = None, None
        for at, interval, rate in np.concatenate(batches[symbol, 'fundingRate']):
            index = round((at - FIRST) / STEP)
            if abs(FIRST + index*STEP - at) > 60 or not np.isfinite(rate) or interval not in (1,2,4,8):
                raise ValueError(f'Invalid funding record for {symbol}: {at}')
            if previous_index is not None and (index-previous_index)*STEP/3600 not in (previous_interval,interval):
                raise ValueError(f'Missing or duplicate funding observation for {symbol}: {at}')
            funding[index] = float(rate)
            previous_index,previous_interval = index,interval
        if not funding or min(funding)!=0 or not 0<END-(FIRST+max(funding)*STEP)<=8*3600:
            raise ValueError(f'Incomplete funding boundaries for {symbol}')
        data[symbol] = (
            np.concatenate(batches[symbol, 'klines']),
            np.concatenate(batches[symbol, 'markPriceKlines']),
            funding,
        )
    return data, manifests
