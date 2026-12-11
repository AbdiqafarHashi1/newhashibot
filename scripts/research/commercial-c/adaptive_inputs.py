"""Restore only market-condition inputs used by confirmed frozen opportunities."""
from concurrent.futures import ThreadPoolExecutor
import json

from market import PERIODS
from quotes import CACHE, OUT, atomic_json, claim_usage, month_bounds, prepare
from session_study import REPORT, read_gz

PERIODS["july"] = (["2026-07"],"2026-07-06","2026-08-01")
CHRONO = ("discovery","transfer","july","selection","review")
ORDERED = ("transfer","july","review")


def inventories():
    records=json.loads((OUT/"data-manifest.json").read_text())["inputs"]+json.loads((OUT/"july-inputs.json").read_text())["exness"]
    return {(r["symbol"],r["month"]):r for r in records}


def restore():
    pins=inventories()
    pairs=set()
    for phase in CHRONO:
        symbols={e["symbol"] for e in read_gz(OUT/f"events-{phase}.json.gz")["events"]}
        for month in PERIODS[phase][0]:
            for market in ("fx","gold"):
                claim_usage(CACHE,market,*month_bounds(month),"development","Mission-C")
            pairs.update((s,month) for s in symbols)
    def verified(key):
        r=prepare(key,{},pins)
        expected=pins[key]
        if any(expected[f]!=r[f] for f in ("symbol","month","archive_sha256","rows_sha256")):
            raise ValueError("Adaptive quote source changed")
        return f"{key[0]}-{key[1]}",{k:r[k] for k in ("url","archive_sha256","rows_sha256")}
    with ThreadPoolExecutor(max_workers=3) as pool:
        data=dict(pool.map(verified,sorted(pairs)))
    atomic_json(REPORT/"adaptive-inputs.json",data)
    print("Verified",len(data),"symbol-months")


if __name__=="__main__":
    restore()
