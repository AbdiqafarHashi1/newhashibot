"""Build native five-minute development data from the fixed UTC-day scope."""
import argparse
import csv
import gzip
import hashlib
import io
import json
import math
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path
from subprocess import run

START = date(2026, 11, 1)
END = date(2026, 11, 27)  # Exclusive. Do not read dates reserved for validation.
BASE = "https://data.binance.vision/data/futures/um/daily/klines"
ROOT = Path(__file__).resolve().parent.parent
W = 300_000


def epoch(day):
    return (day - date(1970, 1, 1)).days * 86_400_000


def required_days():
    result = set()
    for panel in ("core", "ten"):
        receipt = ROOT / "crypto-vip-canonical-smoke" / (panel + "-confirmed.json.gz")
        for s in json.loads(gzip.decompress(receipt.read_bytes())):
            symbol = s["symbol"]
            if symbol == "DOGEUSDT":
                continue  # Exact native archive already committed.
            day = date.fromisoformat(s["event"]["at"][:10])
            expiry = s["plan"]["entry_plan"]["expires_at"]
            last = date.fromisoformat(expiry[:10])
            if expiry[11:19] != "00:00:00":
                last += timedelta(days=1)
            assert START <= day < END
            for i in range((min(last, END) - day).days):
                result.add((symbol, day + timedelta(days=i)))
    return sorted(result)


def read_day(work, fetch, symbol, day):
    name = f"{symbol}-5m-{day}.zip"
    url = f"{BASE}/{symbol}/5m/{name}"
    path = work / name
    for suffix in (".CHECKSUM", ""):
        p = work / (name + suffix)
        if fetch and not p.exists():
            tmp = p.with_suffix(p.suffix + ".partial")
            run(["curl", "-fLsS", "--retry", "2", "--retry-max-time", "30",
                 "--max-time", "12", "--max-filesize", "200000", "-o", str(tmp),
                 url + suffix], check=True)
            tmp.replace(p)
    payload = path.read_bytes()
    checksum = (work / (name + ".CHECKSUM")).read_text().split()
    digest = hashlib.sha256(payload).hexdigest()
    assert checksum == [digest, name] or checksum == [digest, "*" + name], name
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        assert len(archive.namelist()) == 1, name
        rows = list(csv.reader(io.StringIO(archive.read(archive.namelist()[0]).decode("utf-8-sig"))))
    if not rows[0][0].isdigit():
        assert rows[0][:5] == ["open_time", "open", "high", "low", "close"], name
        rows = rows[1:]
    first = epoch(day)
    assert len(rows) == 288, name
    out = []
    for i, r in enumerate(rows):
        at = first + i * W
        assert len(r) == 12 and int(r[0]) == at and int(r[6]) == at + W - 1, name
        o, h, l, c = prices = [float(v) for v in r[1:5]]
        assert all(math.isfinite(v) and v > 0 for v in prices), name
        assert l <= min(o, c) <= max(o, c) <= h, name
        out.append([at, *prices])
    return symbol, out, dict(file=name, url=url, sha256=digest, rows=len(out), first=first,
                             last=first + 287 * W)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    work = args.directory
    work.mkdir(parents=True, exist_ok=True)
    pairs = required_days()
    print(f"Scope: {len(pairs)} daily ZIP/checksum pairs", flush=True)
    candles = {}
    manifest = []
    with ThreadPoolExecutor(max_workers=12) as pool:
        for s, rows, meta in pool.map(lambda a: read_day(work, args.fetch, *a), pairs):
            candles.setdefault(s, []).extend(rows)
            manifest.append(meta)
    data = json.dumps(candles, separators=(",", ":")).encode()
    (work / "candles.json.gz").write_bytes(gzip.compress(data, mtime=0))
    (work / "manifest.json").write_text(json.dumps(dict(
        candles_sha256=hashlib.sha256(data).hexdigest(), files=manifest), indent=2) + "\n")


if __name__ == "__main__":
    main()
