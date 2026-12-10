"""Restore bounded inputs for the independent options, range and carry research."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
import hashlib
import json
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import pandas as pd

from quotes import CACHE, OUT, atomic_json, checksum, claim_usage, month_bounds, prepare, records


REPORT = Path("docs/research/commercial-C-standalone-20261210")
BLOCKS = {
    "autumn": (("2025-09", "2025-10"), "2025-09-10", "2025-11-01", ("2025-09-17", "2025-10-22", "2025-11-19", "2025-12-17")),
    "winter": (("2026-01", "2026-02"), "2026-01-12", "2026-03-01", ("2026-01-21", "2026-02-18", "2026-03-18", "2026-04-15")),
}
SYMBOLS = ("EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "AUDJPY")
S3 = "https://kgc0418-tdw-data-0.s3.amazonaws.com/cftc/eod/"
CFE = "https://cdn.cboe.com/data/us/futures/market_statistics/historical_data/VX/"
ROOT = CACHE / "standalone"


def declared_days(phase):
    months, start, end, _ = BLOCKS[phase]
    return pd.bdate_range(start, pd.Timestamp(end) - pd.Timedelta(days=1)).strftime("%Y-%m-%d").tolist()


def report_days(phase):
    return sorted({v.strftime("%Y-%m-%d") for day in declared_days(phase)
                   for v in pd.bdate_range(end=pd.Timestamp(day) - pd.offsets.BDay(), periods=5)})


def retrieve(url, path, prior):
    path.parent.mkdir(exist_ok=True, parents=True)
    if prior and "sha256" in prior and path.is_file() and checksum(path) == prior["sha256"]:
        return prior
    for attempt in range(2):
        try:
            reuse = path.is_file() and not prior
            req = Request(url, method="HEAD" if reuse else "GET", headers={"User-Agent": "HashiBot historical research"})
            with urlopen(req, timeout=40) as response:
                raw = path.read_bytes() if reuse else response.read()
                stamp = response.headers.get("Last-Modified")
                etag = response.headers.get("ETag", "").strip('"')
                modified = int(parsedate_to_datetime(stamp).timestamp()*1000) if stamp else None
            if len(etag) == 32 and all(c in "0123456789abcdef" for c in etag.lower()):
                if hashlib.md5(raw).hexdigest() != etag.lower():
                    raise ValueError("Vendor object checksum mismatch: "+url)
            digest = hashlib.sha256(raw).hexdigest()
            if prior and prior.get("sha256", digest) != digest:
                raise ValueError("Pinned object changed: "+url)
            if not reuse:
                tmp = path.with_suffix(path.suffix+".part")
                tmp.write_bytes(raw)
                tmp.replace(path)
            return dict(url=url, filename=path.name, sha256=digest, bytes=len(raw), modified_ms=modified, etag=etag)
        except HTTPError as exc:
            if exc.code in (403,404) and not (prior and prior.get("sha256")):
                return dict(url=url,filename=path.name,http_status=exc.code,disposition="source_unavailable")
            if attempt or exc.code < 500:
                raise
        except (TimeoutError,URLError):
            if attempt:
                raise


def acquire(phase, kind):
    months, _, _, expiries = BLOCKS[phase]
    for month in months:
        for market in ("fx", "gold"):
            claim_usage(CACHE,market,*month_bounds(month),"development","Mission-C")
    path = REPORT / f"{phase}-{kind}-inputs.json"
    saved = json.loads(path.read_text()) if path.exists() else {}
    if kind == "dealer":
        baseline = json.loads((OUT / "data-manifest.json").read_text())["inputs"]
        prior = {(r["symbol"],r["month"]):r for r in baseline}
        prior.update({(r["symbol"],r["month"]):r for r in saved.values() if "archive_sha256" in r})
        pins = {u:r["sha256"] for r in records() if r["venue"] == "Exness Raw Spread" and r["hash_unit"] == "archive" for u in r["urls"]}
        jobs = [(s,m) for m in months for s in SYMBOLS]
        def task(job):
            symbol, month = job
            key = symbol+"-"+month
            try:
                return key,prepare(job,pins,prior)
            except HTTPError as exc:
                if exc.code != 404 or job in prior:
                    raise
                return key,dict(symbol=symbol,month=month,url=exc.url,http_status=404,disposition="source_unavailable")
    elif kind == "options":
        jobs = report_days(phase)
        def task(day):
            filename = "CFTC_CUMULATIVE_FOREX_"+day.replace("-","_")+".zip"
            return day,retrieve(S3+filename,CACHE/"fx-options"/filename,saved.get(day))
    else:
        jobs = expiries
        def task(expiry):
            filename = "VX_"+expiry+".csv"
            return expiry,retrieve(CFE+filename,ROOT/"vx"/filename,saved.get(expiry))
    with ThreadPoolExecutor(max_workers=3 if kind=="dealer" else 4) as executor:
        for key,record in executor.map(task,jobs):
            saved[key] = record
            atomic_json(path,saved)
    print(phase,kind,len(saved),"inputs,",sum(r.get("disposition")=="source_unavailable" for r in saved.values()),"unavailable",flush=True)


if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("phase",choices=BLOCKS)
    p.add_argument("kind",choices=("dealer","options","curve"))
    args=p.parse_args()
    acquire(args.phase,args.kind)
