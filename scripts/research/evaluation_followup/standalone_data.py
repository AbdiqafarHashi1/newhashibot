"""Restore bounded quarter-hour prints and verify the preannounced release calendar."""
import argparse
from calendar import month_name
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from html import unescape
import re
from urllib.request import Request, urlopen
from zipfile import ZipFile
from zoneinfo import ZoneInfo

import pandas as pd

from paths import OUT as PREVIOUS, ROOT, STORE
from data import atomic_json, checksum, claim_usage, materialize, month_bounds, read_json, records
from position_data import request

OUTPUT = PREVIOUS.parent/"crypto-prop-standalone-20261210"
SYMBOLS = ("BTCUSDT","ETHUSDT","SOLUSDT","ADAUSDT","AVAXUSDT","BNBUSDT","DOGEUSDT","LINKUSDT","SUIUSDT","XRPUSDT")
PERIODS = {"train":("2025-01-01","2026-01-01"),"internal":("2026-01-01","2026-11-01"),
           "prior":("2024-01-01","2024-10-01")}
FED = "https://www.federalreserve.gov/newsevents/pressreleases/"
NY = ZoneInfo("America/New_York")
Q = 900


def interval(window):
    a,b = (datetime.fromisoformat(d).replace(tzinfo=timezone.utc) for d in PERIODS[window])
    warm = (a-timedelta(days=1)).replace(day=1)
    return warm,a,b


def manifest(window, symbols=SYMBOLS):
    warm,start,end = interval(window)
    claim_usage(STORE,"crypto",warm.isoformat(),end.isoformat(),"development","evaluation-standalone-structures")
    dst = OUTPUT/f"{window}-inputs.json"
    if dst.is_file():
        old = read_json(dst)
        if old["symbols"] != list(symbols):
            raise ValueError("Requested contracts differ from the registered inputs")
        return old
    retained = {u:r for r in records() for u in r.get("urls",[]) if "/15m/" in u}
    for r in read_json(PREVIOUS/"us-open-train-inputs.json")["objects"]:
        retained.setdefault(r["urls"][0],r)
    jobs = [(s,month.strftime("%Y-%m")) for month in pd.date_range(warm,end,freq="MS",inclusive="left") for s in symbols]
    def restore(job):
        symbol,month = job
        name = f"{symbol}-15m-{month}.zip"
        url = f"https://data.binance.vision/data/futures/um/monthly/klines/{symbol}/15m/{name}"
        lo,hi = month_bounds(month)
        known = retained.get(url)
        if known and known["hash_unit"]=="archive":
            pin = known["sha256"]
        else:
            line = request(url+".CHECKSUM").decode().split()
            if len(line)!=2 or line[1].lstrip("*")!=name or not re.fullmatch("[0-9a-f]{64}",line[0]):
                raise ValueError("Exchange manifest does not identify "+name)
            pin = line[0]
        meta = dict(instrument=symbol,start=lo,end_exclusive=hi,venue="Binance",data_type="USD-M 15m klines",
                    hash_unit="archive",path=None,sha256=pin,urls=[url])
        if known and known.get("path") and known["hash_unit"]=="archive":
            source = materialize(known,STORE)
            meta["path"] = str(source.relative_to(ROOT))
        else:
            materialize(meta,STORE,fetch=True)
        return meta
    with ThreadPoolExecutor(8) as pool:
        objects = list(pool.map(restore,jobs))
    result = dict(warmup=warm.isoformat(),start=start.isoformat(),end_exclusive=end.isoformat(),
                  symbols=list(symbols),objects=objects)
    atomic_json(dst,result)
    return result


def bars(meta, symbol):
    parts = []
    for r in meta["objects"]:
        if r["instrument"]!=symbol:
            continue
        path = ROOT/r["path"] if r["path"] else STORE/"objects"/r["sha256"]
        if not path.is_file():
            path = materialize(r,STORE,fetch=True)
        if checksum(path)!=r["sha256"]:
            raise ValueError(f"Changed quarter-hour archive {symbol}")
        with ZipFile(path) as archive, archive.open(archive.namelist()[0]) as file:
            frame = pd.read_csv(file,header=None,usecols=[0,1,2,3,4,5,7])
        frame.columns = ["at","o","h","l","c","v","quote"]
        frame = frame[frame["at"].astype(str).str.fullmatch(r"[0-9]+")].astype(float)
        parts.append(frame)
    panel = pd.concat(parts,ignore_index=True)
    panel["at"] = panel["at"].astype("int64")//1000
    start = int(pd.Timestamp(meta["warmup"]).timestamp())
    end = int(pd.Timestamp(meta["end_exclusive"]).timestamp())
    if panel["at"].tolist()!=list(range(start,end,Q)):
        raise ValueError(f"Incomplete or duplicated 15m clock for {symbol}")
    if not ((panel.l>0)&(panel.l<=panel[["o","c"]].min(axis=1))&
            (panel.h>=panel[["o","c"]].max(axis=1))&(panel.v>=0)&(panel.quote>=0)).all():
        raise ValueError(f"Invalid quarter-hour bar for {symbol}")
    return panel.set_index("at")


def fed_page(url):
    with urlopen(Request(url,headers={"User-Agent":"Mozilla/5.0"}),timeout=30) as response:
        raw = response.read()
    prose = " ".join(unescape(re.sub(r"<[^>]+>"," ",raw.decode())).split())
    return prose, sha256(raw).hexdigest()


def calendar(window):
    _,start,end = interval(window)
    year = start.year
    publication = "20230623" if year==2024 else "20240809"
    url = FED+f"monetary{publication}a.htm"
    text,source_sha = fed_page(url)
    if year==2024:
        segment = text.split("tentative meeting schedule for 2024:",1)[1].split("January 28-29, 2025",1)[0]
        dates = []
        for first,last,day in re.findall(r"([A-Z][a-z]+) \d{1,2}-(?:([A-Z][a-z]+) )?(\d{1,2}) \(",segment):
            dates.append((last or first,int(day)))
    else:
        segment = text.split(f"For {year}:",1)[1].split("For 2026:" if year==2025 else "2027",1)[0]
        dates = [(m,int(d)) for m,d in re.findall(r"and (?:Wednesday|Thursday), ([A-Z][a-z]+) (\d{1,2})",segment)]
    if len(dates)<8:
        raise ValueError("Incomplete advance FOMC calendar")
    releases = []
    for m,d in dates[:8]:
        at = datetime(year,list(month_name).index(m),d,14,tzinfo=NY)
        if not start<=at<end:
            continue
        official = FED+f"monetary{at:%Y%m%d}a.htm"
        statement,statement_sha = fed_page(official)
        if "Federal Reserve issues FOMC statement" not in statement or not re.search(r"For release at 2:00 p\.m\. (EST|EDT)",statement):
            raise ValueError("Unconfirmed regular statement "+official)
        releases.append(dict(at=int(at.timestamp()),date=at.date().isoformat(),statement=official,sha256=statement_sha))
    return dict(advance_schedule=url,published=publication,source_sha256=source_sha,releases=releases)


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=PERIODS,required=True)
    args = parser.parse_args()
    meta = manifest(args.window)
    dest = OUTPUT/f"{args.window}-fomc.json"
    if not dest.exists():
        atomic_json(dest,calendar(args.window))
    print(args.window,len(meta["objects"]),"exchange archives and",len(read_json(dest)["releases"]),"regular statements")
