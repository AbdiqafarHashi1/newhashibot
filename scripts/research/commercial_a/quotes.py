"""Small top-of-book and minute-reset audit at preselected development timestamps."""
import csv
import gzip
import hashlib
import io
from pathlib import Path
from urllib.request import urlopen
from urllib.error import HTTPError
from zipfile import ZipFile

import pandas as pd
from inputs import EVIDENCE, STORE, atomic_json, claim_usage
from data import checksum, read_json
from transfer import NAME
from signals import H, archived


def quote_day(event):
    t,s,side,width=event
    date=pd.Timestamp(t,unit="s",tz="UTC").normalize()
    nxt=date+pd.Timedelta(days=1)
    claim_usage(STORE,"crypto",date.isoformat(),nxt.isoformat(),"development","mission-A-L1")
    url="https://datasets.tardis.dev/v1/binance-futures/quotes/"+date.strftime("%Y/%m/%d/")+s+".csv.gz"
    path=STORE/"quotes"/(date.strftime("%Y-%m-%d")+"-"+s+".csv.gz")
    if not path.exists():
        try:
            with urlopen(url,timeout=60) as response, path.with_suffix(".part").open("wb") as dest:
                while block:=response.read(1024*1024):
                    dest.write(block)
            path.with_suffix(".part").replace(path)
        except HTTPError as err:
            return dict(url=url,at=t,symbol=s,status=f"unavailable HTTP {err.code}")
    data=archived(STORE/"archives/klines"/f"{s}-1h-{date:%Y-%m}.zip")
    ref=float(data.loc[data.iloc[:,0]==t*1000].iloc[0,1])
    observed={}
    with gzip.open(path,"rt") as stream:
        for row in csv.DictReader(stream):
            if row["symbol"]!=s:
                raise ValueError("Unexpected quote symbol")
            local=int(row["local_timestamp"]);exchange=int(row["timestamp"])
            if local<t*1000000 or exchange<t*1000000:continue
            bid=float(row["bid_price"] or 0);ask=float(row["ask_price"] or 0)
            if not 0<bid<=ask:continue
            for delay in (0,5,15,60):
                if delay in observed or local<(t+delay)*1000000:
                    continue
                crossing=ask if side>0 else bid
                size=float(row[("ask_amount" if side>0 else "bid_amount")] or 0)
                stop_fill=(crossing-side*width)*(1-side*.0005)
                unit_risk=side*(crossing-stop_fill)+.0006*(crossing+stop_fill)
                quantity=25000*.0055/unit_risk
                observed[delay]=dict(local_us=local,exchange_us=exchange,bid=bid,ask=ask,top_size=size,
                    spread_bps=(ask-bid)/((ask+bid)/2)*10000,
                    crossing_vs_bar_open_bps=side*(crossing/ref-1)*10000,
                    reference_quantity=quantity,fits_055pct_reference_order=size>=quantity)
            if len(observed)==4:break
    return dict(url=url,sha256=checksum(path),owner="A",use="event-level L1 reference, previous calendar dates",
                start=date.isoformat(),end_exclusive=nxt.isoformat(),symbol=s,side=side,
                at=t,reference_open=ref,width=width,quotes=observed)


def main():
    (STORE/"quotes").mkdir(exist_ok=True)
    events=read_json(EVIDENCE/"nominee-events.json.gz")["events"][NAME]
    groups={}
    for event in events:
        d=pd.Timestamp(event[0],unit="s",tz="UTC")
        if d.day==1:
            groups.setdefault((d.year,(d.month-1)//6),event)
    output=[quote_day(e) for e in groups.values()]
    atomic_json(EVIDENCE/"quote-sample.json",dict(rule="first frozen signal on a free first-of-month sample per half-year",
        venue="Binance USD-M Tardis archived L1, observed size only",samples=output))
    print([(s["symbol"],len(s.get("quotes",{})),s.get("status")) for s in output])


if __name__=="__main__":
    main()

