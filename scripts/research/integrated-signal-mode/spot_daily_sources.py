"""Restore only the original BTC/ETH daily inputs, verifying the retained response hashes."""
import sys
from pathlib import Path
import json,hashlib
ROOT=Path(__file__).resolve().parents[3];sys.path.insert(0,str(ROOT/'scripts/research/daily-specialists'))
from watchlist import acquire
cache=ROOT/'.tmp/signal-spot-daily';cache.mkdir(exist_ok=True)
pinned=json.loads((ROOT/'docs/research/daily-connected/summary.json').read_text())['sources']
stages=json.loads((ROOT/'scripts/research/daily-specialists/watchlist-protocol.json').read_text())['stages']
for symbol in ('BTCUSDT','ETHUSDT'):
    for stage in stages: acquire(cache,symbol,stage)
for spec in pinned:
    if hashlib.sha256((cache/spec['file']).read_bytes()).hexdigest()!=spec['rawSha256']: raise ValueError(spec['file'])
print('Verified',len(pinned),'daily source pages')
