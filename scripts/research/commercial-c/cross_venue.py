"""Record the preregistered Gold feed probes. No outcome scoring and no cross-venue fills."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import lzma
import re
import struct
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from quotes import CACHE, OUT, atomic_json


def probe(request):
    venue, date, hour, url = request
    result = dict(venue=venue, date=date, utc_hour=hour, url=url)
    try:
        with urlopen(Request(url, headers={"User-Agent": "HashiBot-Research/1.0"}), timeout=25) as response:
            payload = response.read(4_000_001)
            result.update(status=response.status, content_type=response.headers.get("Content-Type"))
        if len(payload) > 4_000_000:
            raise ValueError("Probe size exceeded")
        result.update(bytes=len(payload), sha256=hashlib.sha256(payload).hexdigest())
        if venue == "Dukascopy SWFX":
            rows=list(struct.iter_unpack(">IIIff",lzma.decompress(payload)))
            if (not rows or any(t>=3600000 or bid<=0 or ask<bid for t,ask,bid,_,_ in rows)
                    or any(b[0]<a[0] for a,b in zip(rows,rows[1:]))):
                raise ValueError("Clock or paired quote validation failed")
            path=CACHE/f"swfx-XAUUSD-{date}-{hour:02}.bi5"
            path.write_bytes(payload)
            result.update(paired_ticks=len(rows),first_ms=rows[0][0],last_ms=rows[-1][0],
                          first_bid_integer=rows[0][2],first_ask_integer=rows[0][1])
        else:
            page=payload.decode("utf-8","replace")
            result["dated_tick_form"]=bool(re.search(r'name=["\']tk["\']',page,re.I) and "XAUUSD" in page.upper())
    except (ValueError,OSError,EOFError,struct.error,HTTPError,URLError,lzma.LZMAError) as exc:
        result.update(status=getattr(exc,"code",result.get("status")), error=str(exc))
    return result


if __name__=="__main__":
    requests=[]
    for m,d in ((4,8),(10,2)):
        dt=f"2026-{m:02}-{d:02}"
        for h in (8,14):
            requests.append(("Dukascopy SWFX",dt,h,
                 f"https://datafeed.dukascopy.com/datafeed/XAUUSD/2026/{m-1:02}/{d:02}/{h:02}h_ticks.bi5"))
        requests.append(("HistData Generic ASCII tick",dt,None,
             f"https://www.histdata.com/download-free-forex-historical-data/?/ascii/tick-data-quotes/XAUUSD/2026/{m:02}"))
    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes=list(pool.map(probe,requests))
    record=dict(purpose="Availability and quote structure only",checked_utc=datetime.now(timezone.utc).isoformat(),
                probes=outcomes)
    # A later transport attempt is a new receipt. Preserve the original evidence in Git.
    path=OUT/"cross-venue-input.json"
    if path.exists():
        path=CACHE/("cross-venue-"+record["checked_utc"].replace(":","-")+".json")
    atomic_json(path,record)
    for item in outcomes:
        print(item["venue"],item["date"],item["utc_hour"],item.get("status"),item.get("paired_ticks"),item.get("dated_tick_form"),item.get("error",""))

