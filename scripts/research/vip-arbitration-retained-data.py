import tarfile
import gzip
import json
import re
import sys
from collections import defaultdict

QUARTER = 900000
HOUR = QUARTER * 4
DAY = HOUR * 24
GROUPS = {'15m': QUARTER, '1h': HOUR, '4h': 4*HOUR, '1d': DAY}
SOURCE = 'docs/research/personal-edge-20261127/crypto-source-data.tar.gz'
SYMBOLS = ('BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT')

def bars(rows, width):
    return [{'at': row[0] + width, **dict(zip(('open','high','low','close','volume'), map(float,row[1:6])))} for row in rows]

def combine(quarters, width):
    groups = defaultdict(list)
    for row in quarters:
        groups[(row['at']-1)//width*width+width].append(row)
    return [{'at': at, 'open': r[0]['open'], 'high': max(x['high'] for x in r),
             'low': min(x['low'] for x in r), 'close': r[-1]['close'], 'volume': sum(x['volume'] for x in r)}
            for at,r in sorted(groups.items())
            if len(r) == width//QUARTER and all(x['at'] == at-width+(i+1)*QUARTER for i,x in enumerate(r))]

with tarfile.open(SOURCE) as archive:
    data = {}
    for member in archive.getmembers():
        match = re.fullmatch(r'(klines|funding)-([A-Z]+USDT)-(15m|1h|4h|rates)-\d+-\d+\.json\.gz', member.name)
        if match and match[2] in SYMBOLS:
            rows = json.loads(gzip.decompress(archive.extractfile(member).read()))
            data.setdefault((match[2], match[3]), []).extend(rows)

markets = []
for symbol in SYMBOLS:
    quarter = bars(sorted(data[symbol, '15m']), QUARTER)
    frames = {'15m': quarter}
    for tf, width in GROUPS.items():
        if tf == '15m':
            continue
        native = bars(sorted(data.get((symbol, tf), [])), width)
        frames[tf] = list(sorted({r['at']: r for r in [*native, *combine(quarter, width)]}.values(), key=lambda r:r['at']))
    funding = []
    raw = sorted(data[symbol,'rates'], key=lambda r:r['fundingTime'])
    for prev, cur in zip(raw, raw[1:]):
        interval = (cur['fundingTime'] - prev['fundingTime'])/HOUR
        funding.append({'at':cur['fundingTime'], 'rate':float(cur['fundingRate']), 'intervalHours':interval})
    markets.append({'symbol':symbol, 'bars':frames, 'funding':funding,
                    'roundTripBps':16})
json.dump({'from':1793491200000, 'until':1795737600000, 'markets':markets}, sys.stdout, separators=(',',':'))
