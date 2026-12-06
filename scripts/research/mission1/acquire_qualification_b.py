"""Only missing frozen three-symbol history; reuse cached bytes, persist responses."""
import concurrent.futures
import hashlib
import importlib.util
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[3]
spec=importlib.util.spec_from_file_location('existing_acquisition',ROOT/'scripts/research/gold-turbo/acquire_crypto_validation.py')
a=importlib.util.module_from_spec(spec);spec.loader.exec_module(a)
OUT=ROOT/'docs/research/mission1-qualification-b-20261202';a.OUT=OUT/'data'

def main():
    a.OUT.mkdir(parents=True,exist_ok=True)
    start,end=a.ms('2025-05-01'),a.ms('2025-08-01')
    jobs=[job for symbol in ('BTCUSDT','ETHUSDT','SOLUSDT') for job in [
        ('klines',symbol,'4h',a.ms('2025-03-01'),start),
        ('klines',symbol,'15m',start,end),
        ('funding',symbol,'rates',start,end)]]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:manifests=list(pool.map(a.acquire,jobs))
    index={'start':start,'end':end,'source':'First-party public Binance API, missing local/durable history only',
           'manifests':manifests,'specs_source':'docs/research/personal-edge-20261127/data-index.json',
           'specs_limitation':'Retained2026 volume/notional filters used as explicit historical scenario; not2025 verified rules',
           'recovery':'Local original files absent; two durable title searches found no matching Crypto datasets. Cached files never downloaded again.',
           'holdout_accessed':False}
    (OUT/'data-index.json').write_text(json.dumps(index,indent=2)+'\n');print('Persisted9 verified response datasets')

if __name__=='__main__':main()
