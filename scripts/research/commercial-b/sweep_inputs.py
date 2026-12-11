"""Restore only the already scoped first-day aggressive-trade sources for the quote pilot."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from acquire import HERE, read_json
from qualify import lock
from quote_audit import restore


def main(store):
    target=HERE/"sweep-inputs.json"
    pins={(r["date"],r["symbol"]):r for r in read_json(target)} if target.exists() else {}
    keys=sorted((r["date"],r["symbol"]) for r in read_json(HERE/"quote-inputs.json"))
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows=list(pool.map(lambda k:restore(k,store,pins.get(k),"trades"),keys))
    lock(target,rows)
    print(sum(r["status"]=="verified" for r in rows),"trade-day inputs verified of",len(rows),flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store",type=Path,required=True)
    main(parser.parse_args().store)
