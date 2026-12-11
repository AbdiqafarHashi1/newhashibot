"""Restore September and October development inputs after the profit-first portfolio is fixed."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from acquire import HERE, archive, claim_usage, read_json
from inventory_inputs import restore
from profit_first import locked
from qualify import lock
from spot_flow import restore_spot


def acquire(store):
    locked()
    old = read_json(HERE / "adaptive-inputs.json")
    first, last = "2026-07-01T00:00:00Z", "2026-11-01T00:00:00Z"
    claim_usage(store, "crypto", first, last, "development", "mission-B-profit-first")
    names = sorted(r["symbol"] for r in old["rosters"]["2026-08"]["constituents"])
    months = ["2026-07","2026-08","2026-09","2026-10"]
    output = HERE / "profit-inputs.json"
    source = read_json(output) if output.exists() else old
    pins = {(r["symbol"],r["month"],r["kind"]):r for r in source["archives"]}
    def get(key):
        symbol, month, kind = key
        if kind == "spot":
            return restore_spot(symbol, month, store, pins.get(key))
        return archive(key, store, pins.get(key))
    jobs = [(s,m,k) for s in names for m in months for k in ("klines","fundingRate","spot")]
    with ThreadPoolExecutor(max_workers=6) as pool:
        records = list(pool.map(get, jobs))
    lock(output, dict(start=first, end_exclusive=last, archives=records,
                      rosters={m:dict(constituents=[dict(symbol=s) for s in names]) for m in months}))
    print(sum(r["status"] == "verified" for r in records), "of", len(records), "monthly objects", flush=True)
    restore(store, "profit")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", type=Path, required=True)
    acquire(parser.parse_args().store.resolve())
