"""Verify public index klines before using the perp/index dislocation hypothesis."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen
import time
from inputs import EVIDENCE, END, START, STORE, atomic_json, claim_usage
from data import read_json, month_bounds, development_only


def one(item):
    symbol,month=item
    a,b=month_bounds(month)
    development_only(a,b)
    name=f"{symbol}-1h-{month}.zip"
    url=f"https://data.binance.vision/data/futures/um/monthly/indexPriceKlines/{symbol}/1h/{name}"
    target=STORE/"index"/name
    sidecar=target.with_suffix(".sha256")
    for attempt in range(3):
        try:
            if not sidecar.exists():
                with urlopen(url+".CHECKSUM",timeout=30) as response:
                    digest=response.read().decode().split()[0]
                if len(digest)!=64:
                    raise ValueError("Malformed exchange checksum")
                sidecar.write_text(digest)
            expected=sidecar.read_text().strip()
            if not target.is_file():
                with urlopen(url,timeout=30) as response:
                    raw=response.read()
                if sha256(raw).hexdigest()!=expected:
                    raise ValueError("Index digest differs")
                target.write_bytes(raw)
            if sha256(target.read_bytes()).hexdigest()!=expected:
                raise ValueError("Cached index digest differs")
            return dict(symbol=symbol,start=a,end_exclusive=b,url=url,sha256=expected)
        except OSError:
            if attempt==2:
                raise
            time.sleep(attempt+1)


if __name__=="__main__":
    claim_usage(STORE,"crypto",START,END,"development","mission-A-index")
    (STORE/"index").mkdir(parents=True,exist_ok=True)
    inputs=read_json(EVIDENCE/"inputs.json")
    pairs=sorted({(r["instrument"],r["start"][:7]) for r in inputs["objects"] if r["data_type"]=="klines"})
    with ThreadPoolExecutor(8) as pool:
        rows=list(pool.map(one,pairs))
    atomic_json(EVIDENCE/"index-manifest.json",dict(owner="A",market="Binance USD-M index, observed fixed ten",
        use="development, first Mission A import; cross-environment first use unverified",purpose="prior perp/index premium",
        warmup_start=START,first_entry="2025-01-01",end_exclusive=END,horizon_hours=72,objects=rows))
    print(len(rows),"index archives verified")

