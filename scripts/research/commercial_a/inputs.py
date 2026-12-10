"""Restore only the bounded, previously used Cell 47 reference inputs."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse
import hashlib
import inspect  # Load stdlib before the legacy mission1/inspect.py is on sys.path.
import json
import os
import sys
import time

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "scripts/research/foundation"))
from data import atomic_json, claim_usage, materialize, millis, records

STORE = ROOT / ".tmp/mission-a"
EVIDENCE = ROOT / "docs/research/commercial-A-20261209"
START = "2024-10-01T00:00:00Z"
END = "2026-11-01T00:00:00Z"
V2 = "27882fb1b8929f4023f6f4feaf0505b2bef53c18"


def restore(fetch):
    claim_usage(STORE, "crypto", START, END, "development", "mission-A")
    rows = [r for r in records() if r["evidence"].endswith("crypto-prop-ten-coin-20261208/receipt.json.gz")
            and millis(START) <= millis(r["start"]) and millis(r["end_exclusive"]) <= millis(END)]
    rows.sort(key=lambda r: (r["start"], r["data_type"], r["instrument"], r["urls"][0]))
    def one(row):
        for attempt in range(3):
            try:
                path = materialize(row, STORE, fetch=fetch)
                break
            except OSError:
                if attempt == 2 or not fetch:
                    raise
                time.sleep(1 + 2 * attempt)
        target = STORE / "archives" / row["data_type"] / row["urls"][0].split("/")[-1]
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists():
            os.link(path, target)
        if hashlib.sha256(target.read_bytes()).hexdigest() != row["sha256"]:
            raise ValueError(f"Stale input at {target}")
        target.with_suffix(".sha256").write_text(row["sha256"] + "\n")
    with ThreadPoolExecutor(max_workers=8) as pool:
        for i, _ in enumerate(pool.map(one, rows), 1):
            if i % 100 == 0:
                print(f"Verified {i}/{len(rows)} historical objects", flush=True)
    manifest = dict(mission="A", market="Binance USD-M perpetuals", use="previously used development",
                    purpose="matched $25k accounts and causal discovery on the frozen benchmark panel",
                    inclusive_start=START, exclusive_end=END, warmup_end="2025-01-01T00:00:00Z",
                    selection_end="2026-01-01T00:00:00Z", forward_horizon="bounded by fold or account end",
                    symbols=sorted({r["instrument"] for r in rows}), objects=[
                        {k:r[k] for k in ("instrument","data_type","start","end_exclusive","sha256","urls")}
                        for r in rows])
    atomic_json(EVIDENCE / "inputs.json", manifest)
    print(f"Verified {len(rows)} objects")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fetch", action="store_true")
    restore(parser.parse_args().fetch)
