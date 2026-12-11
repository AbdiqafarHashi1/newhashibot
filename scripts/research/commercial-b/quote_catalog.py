"""Inspect the exchange archive catalog for matched bookTicker months without fetching market observations."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode
from urllib.request import urlopen
from xml.etree import ElementTree

from acquire import HERE, read_json, checksum
from qualify import lock


def lookup(item):
    symbol,month=item
    prefix=f"data/futures/um/daily/bookTicker/{symbol}/{symbol}-bookTicker-{month}"
    url="https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?"+urlencode({"list-type":"2","max-keys":2,"prefix":prefix})
    with urlopen(url,timeout=30) as response:
        tree=ElementTree.fromstring(response.read())
    if tree.findtext("{*}Prefix")!=prefix:
        raise ValueError("Archive catalog prefix changed")
    keys=[c.text for c in tree.findall("{*}Contents/{*}Key")]
    if not all(k.startswith(prefix) for k in keys) or int(tree.findtext("{*}KeyCount"))!=len(keys):
        raise ValueError("Archive catalog response invalid")
    return dict(symbol=symbol,month=month,url=url,first_keys=keys,truncated=tree.findtext("{*}IsTruncated")=="true")


def main():
    sample=read_json(HERE/"quote-inputs.json")
    requested=sorted({(r["symbol"],r["date"][:7]) for r in sample})
    with ThreadPoolExecutor(max_workers=5) as pool:
        matches=list(pool.map(lookup,requested))
    control=lookup(("BTCUSDT","2024-01"))
    if not control["first_keys"]:
        raise ValueError("Known historical catalog control was absent")
    lock(HERE/"quote-continuity-catalog.json",dict(quote_inputs_sha256=checksum(HERE/"quote-inputs.json"),
         catalog_control=control,matched_months=matches))
    print(len(matches),"matched contract-months;",sum(bool(r["first_keys"]) for r in matches),"with daily bookTicker keys")


if __name__=="__main__":
    argparse.ArgumentParser(description=__doc__).parse_args()
    main()
