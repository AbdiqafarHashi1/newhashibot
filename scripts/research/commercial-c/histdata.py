"""Request the two dated public HistData forms declared in CROSS-VENUE.md."""
from datetime import datetime, timezone
import argparse
from hashlib import sha256
from html.parser import HTMLParser
from http.cookiejar import CookieJar
import json
from urllib.error import URLError
from urllib.parse import urlencode, urljoin, urlparse
from urllib.request import build_opener, HTTPCookieProcessor, Request
import zipfile

from quotes import CACHE, OUT, atomic_json, checksum, claim_usage, month_bounds


class DownloadForm(HTMLParser):
    def __init__(self):
        super().__init__()
        self.forms=[]
        self.current=None

    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=="form":
            self.current={"action":a.get("action",""),"method":a.get("method","get"),"fields":{}}
            self.forms.append(self.current)
        elif tag=="input" and self.current is not None and a.get("name"):
            self.current["fields"][a["name"]]=a.get("value","")

    def handle_endtag(self,tag):
        if tag=="form":
            self.current=None


def obtain(symbol,month,previous=None):
    root="https://www.histdata.com"
    url=f"{root}/download-free-forex-historical-data/?/ascii/tick-data-quotes/{symbol}/2026/{month}"
    session=build_opener(HTTPCookieProcessor(CookieJar()))
    session.addheaders=[("User-Agent","HashiBot-Research/1.0")]
    r=dict(url=url,month="2026-"+month,requested_market=symbol,transport="public dated form")
    claim_usage(CACHE,"gold" if symbol=="XAUUSD" else "fx",*month_bounds("2026-"+month),"development","Mission-C")
    destination=CACHE/f"histdata-{symbol}-2026-{month}.zip"
    expected=previous.get("archive_sha256") if previous else None
    if expected and destination.is_file() and checksum(destination)==expected:
        return previous
    try:
        with session.open(url,timeout=25) as page:
            parser=DownloadForm()
            parser.feed(page.read(500000).decode("utf-8","replace"))
        form=next(f for f in parser.forms if "tk" in f["fields"])
        fields=form["fields"]
        r["displayed_fields"]={k:v for k,v in fields.items() if k in ("date","datemonth","platform","timeframe","fxpair")}
        if (fields.get("datemonth")!="2026"+month or fields.get("fxpair","").upper()!=symbol
                or fields.get("platform","").upper()!="ASCII" or fields.get("timeframe","").upper()!="T"):
            raise ValueError("Displayed archive does not match the declared instrument, month and tick format")
        target=urljoin(url,form["action"])
        if urlparse(target).hostname!="www.histdata.com" or not target.startswith("https://") or form["method"].lower()!="post":
            raise ValueError("Unexpected form action")
        request=Request(target,data=urlencode(fields).encode(),headers={"Referer":url})
        with session.open(request,timeout=45) as response:
            r.update(http=response.status,disposition=response.headers.get("Content-Disposition"),type=response.headers.get("Content-Type"))
            disposition=(r["disposition"] or "").upper()
            if symbol not in disposition or "2026"+month not in disposition or ".ZIP" not in disposition:
                raise ValueError("Missing exact dated archive disposition")
            path=destination.with_suffix(".zip.partial")
            digest=sha256()
            with path.open("wb") as out:
                while chunk:=response.read(1<<20):
                    digest.update(chunk)
                    out.write(chunk)
            r["archive_sha256"]=digest.hexdigest()
            if expected and r["archive_sha256"]!=expected:
                path.replace(destination.with_name(r["archive_sha256"]+"-"+destination.name))
                raise ValueError("Source archive changed from the registered hash")
        with zipfile.ZipFile(path) as archive:
            symbols=[n for n in archive.namelist() if n.lower().endswith(".csv")]
            if len(symbols)!=1 or symbol not in symbols[0].upper() or "2026"+month not in symbols[0]:
                raise ValueError("Unexpected archive member")
            with archive.open(symbols[0]) as data:
                first=data.readline(500).decode("ascii")
            r.update(member=symbols[0],csv_bytes=archive.getinfo(symbols[0]).file_size,first_record=first.strip())
        path.replace(destination)
    except (ValueError,OSError,StopIteration,URLError,zipfile.BadZipFile) as e:
        r.update(error=str(e),http=getattr(e,"code",r.get("http")))
    return r


if __name__=="__main__":
    options={"gold-probes":[("XAUUSD","04"),("XAUUSD","10")],"yen-rollovers":[("USDJPY","02"),("USDJPY","03")],"gold-july":[("XAUUSD","07")]}
    parser=argparse.ArgumentParser()
    parser.add_argument("dataset",choices=options,nargs="?",default="gold-probes")
    dataset=parser.parse_args().dataset
    target=OUT/("histdata-input.json" if dataset=="gold-probes" else "histdata-"+dataset+".json")
    pins={x["month"]:x for x in json.loads(target.read_text())["results"]} if target.exists() else {}
    results=[obtain(s,m,pins.get("2026-"+m)) for s,m in options[dataset]]
    record=dict(checked_utc=datetime.now(timezone.utc).isoformat(),results=results)
    if target.exists():
        target=CACHE/("histdata-"+record["checked_utc"].replace(":","-")+".json")
    atomic_json(target,record)
    for r in results:
        print(r)

