"""Restore only the two declared earlier development months and record exact dealer inputs."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from urllib.error import HTTPError

from quotes import CACHE, SYMBOLS, atomic_json, claim_usage, month_bounds, prepare, records
from session_study import REPORT


BLOCKS = {
    "october2025": ("2025-10", "2025-10-08", "2025-11-01"),
    "january2026": ("2026-01", "2026-01-08", "2026-02-01"),
}


def acquire(phase):
    month, start, end = BLOCKS[phase]
    for market in ("gold", "fx"):
        claim_usage(CACHE, market, *month_bounds(month), "development", "Mission-C")
    path = REPORT / f"payoff-{phase}-inputs.json"
    previous = json.loads(path.read_text())["symbols"] if path.exists() else {}
    expected = {(s, month): r for s, r in previous.items() if "archive_sha256" in r}
    pins = {url: r["sha256"] for r in records() if r["venue"] == "Exness Raw Spread" and r["hash_unit"] == "archive"
            for url in r["urls"]}

    def restore(symbol):
        try:
            return prepare((symbol, month), pins, expected)
        except HTTPError as exc:
            if exc.code != 404 or (symbol, month) in expected:
                raise
            return {"symbol": symbol, "month": month, "disposition": "source_unavailable", "http_status": exc.code, "url": exc.url}

    with ThreadPoolExecutor(max_workers=3) as pool:
        rows = {r["symbol"]: r for r in pool.map(restore, SYMBOLS)}
    receipt = {"phase": phase, "month": month, "scoring_utc": [start, end], "symbols": rows}
    atomic_json(path, receipt)
    print(phase, sum("archive_sha256" in r for r in rows.values()), "available symbol-months", flush=True)
    return receipt


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("phase", choices=BLOCKS)
    acquire(p.parse_args().phase)
