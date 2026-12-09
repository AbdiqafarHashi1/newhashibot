"""Acquisition limited to the separately declared July 2026 transfer."""
from concurrent.futures import ThreadPoolExecutor
import json
from functools import partial

from quotes import CACHE, OUT, SYMBOLS, atomic_json, claim_usage, month_bounds, prepare, records


def main():
    month="2026-07"
    for market in ("fx","gold"):
        claim_usage(CACHE,market,*month_bounds(month),"development","Mission-C")
    path=OUT/"july-inputs.json"
    prior=json.loads(path.read_text())["exness"] if path.exists() else []
    saved={(r["symbol"],r["month"]):r for r in prior}
    pins={u:r["sha256"] for r in records() if r["venue"]=="Exness Raw Spread" and r["hash_unit"]=="archive" for u in r["urls"]}
    with ThreadPoolExecutor(max_workers=3) as pool:
        rows=list(pool.map(partial(prepare,pins=pins,committed=saved),[(s,month) for s in SYMBOLS]))
    atomic_json(path,dict(mission="C",purpose="frozen comparator and publisher sensitivity",market="FX and metals",
        exness=rows,score_utc=["2026-07-06","2026-08-01"],warmup_utc=["2026-07-01","2026-07-06"],
        label_horizon_minutes=240,first_use="previous access across environments unknown; development only",
        histdata_manifest="histdata-gold-july.json",publisher_clock="fixed UTC-5, decisions and labels restricted to UTC score interval"))


if __name__=="__main__":
    main()

