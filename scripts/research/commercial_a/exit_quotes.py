"""Check first executable-side bracket touch in stratified known exit hours using observed Binance BBO."""
import csv
import gzip
from datetime import datetime, timezone, timedelta
from urllib.request import urlopen
from urllib.error import HTTPError

from reference import EVIDENCE, STORE, HOUR, claim_usage, atomic_json, market, read_json, identity
from data import checksum
from transfer import NAME


def day_key(t):
    return datetime.fromtimestamp(t,timezone.utc).date()


def select():
    raw=read_json(EVIDENCE/"frozen-trades.json.gz")["trades"]
    selected={}
    for r in sorted(raw,key=lambda r:(r["exit_at"],r["symbol"],r["entry_at"])):
        if r["candidate"]!=NAME or r["scenario"]!="base" or r["reason"] not in ("stop","target"):
            continue
        lo=r["exit_at"]-HOUR
        d=day_key(lo)
        if d.day!=1 or day_key(r["exit_at"]+5)!=d or r["entry_at"]>lo:
            continue
        selected.setdefault((d.year,(d.month-1)//6,r["reason"]),r)
    return list(selected.values())


def observe(r, tape, widths):
    t=r["exit_at"];s=r["symbol"];side=r["side"];lo=t-HOUR
    d=day_key(lo)
    start=datetime(d.year,d.month,d.day,tzinfo=timezone.utc)
    end=start+timedelta(days=1)
    claim_usage(STORE,"crypto",start.isoformat(),end.isoformat(),"development","mission-A-BBO-exit")
    url=f"https://datasets.tardis.dev/v1/binance-futures/quotes/{d:%Y/%m/%d}/{s}.csv.gz"
    p=STORE/"quotes"/f"{d.isoformat()}-{s}.csv.gz"
    if not p.exists():
        try:
            with urlopen(url,timeout=60) as src,p.with_suffix(".part").open("wb") as dest:
                while chunk:=src.read(1024*1024):
                    dest.write(chunk)
            p.with_suffix(".part").replace(p)
        except HTTPError as e:
            if e.code==404:return dict(url=url,status="unavailable",symbol=s,start=start.isoformat(),end_exclusive=end.isoformat())
            raise
    width=widths[r["entry_at"],s]
    entry=tape.trade[s][r["entry_at"]]["o"]*(1+side*.0005)
    stop=entry-side*width; target=entry+side*3*width
    spec=stop if r["reason"]=="stop" else target
    unit_risk=side*(entry-stop*(1-side*.0005))+.0006*(entry+stop*(1-side*.0005))
    q=25000*.0055/unit_risk
    first=None;at_ends={};n=0
    with gzip.open(p,"rt") as stream:
        for x in csv.DictReader(stream):
            when=int(x["local_timestamp"]);exchange=int(x["timestamp"])
            if when<(lo*1000000) or exchange<lo*1000000:continue
            if when>(t+6)*1000000:break
            if x["symbol"]!=s:raise ValueError("Symbol mismatch")
            bid=float(x["bid_price"] or 0);ask=float(x["ask_price"] or 0)
            if not 0<bid<=ask:continue
            px=bid if side>0 else ask
            sz=float(x["bid_amount" if side>0 else "ask_amount"] or 0)
            n+=1
            if first is None:
                hit="stop" if side*(px-stop)<=0 else "target" if side*(px-target)>=0 else None
                if hit is None:continue
                first=dict(local_us=when,exchange_us=exchange,kind=hit,px=px,depth=sz)
            for lag in (0,250,1000,5000):
                if str(lag) not in at_ends and when>=first["local_us"]+lag*1000:
                    at_ends[str(lag)]=dict(local_us=when,px=px,depth=sz,full_top_size=sz>=q,
                        signed_shortfall_bps=side*(spec-px)/spec*10000)
            if len(at_ends)==4:break
    return dict(url=url,sha256=checksum(p),symbol=s,start=start.isoformat(),end_exclusive=end.isoformat(),
         opening=r["entry_at"],hourly_exit=t,expected=r["reason"],hour_lo=lo,stop=stop,target=target,quantity=q,
         quote_count_until_resolved=n,first=first,observed_after_touch_ms=at_ends,
         same_first_touch=first is not None and first["kind"]==r["reason"])


if __name__=="__main__":
    tape=market()
    widths={(t,s):w for t,s,side,w in read_json(EVIDENCE/"nominee-events.json.gz")["events"][NAME]}
    samples=[observe(r,tape,widths) for r in select()]
    atomic_json(EVIDENCE/"exit-quotes.json",dict(mission="A",source="Binance futures Tardis public L1",samples=samples,
        select="first eligible stop and target per half-year in a completely public first-of-month reference exit hour",
        scope="conditioned on known exit hours, closing-side displayed touch, modeled taker liquidation; limit queue and provider fills unresolved",
        code=identity(),data_usage="previous market dates, first local exit use",
        events=checksum(EVIDENCE/"frozen-trades.json.gz")))
    print([(s["symbol"],s.get("expected"),s.get("same_first_touch")) for s in samples])

