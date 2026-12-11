"""Weekend inventory reversal at the U.S. cash-equity reopening, standalone spot.

BTC from the first full week after January 11 2024, ETH after July 23 2024.
A full nonholiday Friday close at 16:00 New York and the next Monday 09:30
opening bound the weekend. Exclude shortened-session Fridays after Thanksgiving
and on July 3 or December 24, federal holidays, and Good Friday. Require a
weekend decline of at least half the prior 20 complete daily true ranges.
Go long only if the first 30 minutes close back above the reopening price.
Stop below that half-hour low with at least half a daily ATR of risk. The
published full target is the preceding Friday close and must still offer at
least one initial R. Flatten at 48 hours. No futures, financing or shorting.
Use cached spot only, 0/5/15-minute arrivals, 15/25bps per side and original
0.35R entry tolerance. Keep BTC and ETH separate. Preserve economically
positive discoveries. A finite PF >=1.5 and positive stressed expectancy
separately unlock unmodified 2025–September 2026 transfer per asset.
January–December 2024 discovery is already studied by other hypotheses.
"""
import argparse
from collections import Counter
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from pandas.tseries.holiday import GoodFriday, USFederalHolidayCalendar

from acquire import HERE, checksum
from chain_spot import price_data
from panel import DAY,FIVE
from profit_first import book, realized_risk
from run import write_gz
from strategies import Offer
from subscriber import local_day, result_stats, trade


NY=ZoneInfo("America/New_York")
LAUNCH={"BTC":date(2024,1,11),"ETH":date(2024,7,23)}


def instant(day,h,m):
    return int(datetime.combine(day,time(h,m),NY).timestamp()*1000)


def months(first,last):
    return {str(m):0. for m in pd.period_range(first,last-timedelta(days=1),freq="M")}


def scan(store,stage,asset):
    tape,daily,_=price_data(store,asset,stage)
    first,last=(date(2024,1,1),date(2025,1,1)) if stage=="development" else (date(2025,1,1),date(2026,10,1))
    holiday={t.date() for t in USFederalHolidayCalendar().holidays(first-timedelta(days=5),last)}
    holiday.update(t.date() for t in GoodFriday.dates(pd.Timestamp(first)-pd.Timedelta(days=5),pd.Timestamp(last)))
    thursday=pd.date_range(first-timedelta(days=5),last,freq="W-THU")
    thanksgiving={t.date()+timedelta(days=1) for t in thursday if t.month==11 and 22<=t.day<=28}
    prev=daily.close.shift()
    tr=pd.concat([daily.high-daily.low,(daily.high-prev).abs(),(daily.low-prev).abs()],axis=1).max(axis=1)
    atr=tr.where(prev.notna()&daily.close.notna()).rolling(20).mean()
    bars=tape.native[asset]
    end=tape.start+len(bars)*FIVE
    events=[]
    counts=Counter()
    for t in pd.date_range(first,last,freq="W-MON",inclusive="left"):
        monday=t.date()
        friday=monday-timedelta(days=3)
        if friday<LAUNCH[asset] or monday in holiday or friday in holiday|thanksgiving or (friday.month,friday.day) in ((7,3),(12,24)):
            continue
        counts["calendar_eligible"]+=1
        close,opening=instant(friday,16,0),instant(monday,9,30)
        i,j=(close-tape.start)//FIVE,(opening-tape.start)//FIVE
        if i<1 or j+6>len(bars):
            counts["missing_prior_boundary"]+=1
            continue
        native=bars[j:j+6]
        ref,opening_price=bars[i-1,3],native[0,0]
        prior_day=(opening//DAY-1)*DAY
        width=atr.get(prior_day,np.nan)
        if not np.isfinite([ref,width]).all() or not np.isfinite(native).all() or width<=0:
            counts["missing_price_path"]+=1
            continue
        if ref-opening_price<.5*width:
            continue
        counts["weekend_markdown"]+=1
        entry=native[-1,3]
        if entry<=opening_price:
            continue
        risk=max(entry-native[:,2].min(),.5*width)
        target_ratio=(ref-entry)/risk
        if target_ratio<1 or entry-risk<=0:
            continue
        at=opening+6*FIVE
        cfg=dict(width=1.,target=float(target_ratio),hours=48)
        offer=Offer(at,asset,1,float(entry),float(risk),0.,"reopening_reversal","spot",at)
        arrivals={str(d):trade(tape,offer,cfg,d,end) for d in (0,5,15)}
        events.append(dict(at=at,friday_reference_at=close,price=float(entry),entry_min=float(entry-.35*risk),
                           entry_max=float(entry+.35*risk),stop=float(entry-risk),target=float(ref),deadline=at+48*3600000,arrivals=arrivals))
    arms={}
    for d in (0,5,15):
        for cost in (15,25):
            values=[]
            monthly=months(first,last)
            for e in events:
                a=e["arrivals"][str(d)]
                if "gross_r" in a and a["until"]<end:
                    v=a["gross_r"]-cost/10000*a["side_notional_r"]
                    values.append(v)
                    key=local_day(a["until"])[:7]
                    monthly[key]=monthly.get(key,0.)+v
            arms[f"{d}m/{cost}bps"]=dict(**result_stats(values),**realized_risk(values),monthly_r=monthly,
                                         closed_per_day=len(values)/(last-first).days)
    return dict(counts=dict(counts),events=events,arms=arms)


def run(store,stage):
    rule=Path(__file__)
    sources={f"dated-{stage}-inputs.json":checksum(HERE/f"dated-{stage}-inputs.json"),"rule_sha256":checksum(rule)}
    assets=list(LAUNCH) if stage=="development" else book("reopening-development.json.gz")["advance"]
    results={a:scan(store,stage,a) for a in assets}
    advance=[a for a,r in results.items() if (r["arms"]["15m/25bps"]["profit_factor"] or 0)>=1.5 and r["arms"]["15m/25bps"]["expectancy_r"]>0]
    write_gz(HERE/f"reopening-{stage}.json.gz",dict(sources=sources,assets=results,advance=advance,provider_delivered=None))
    print(stage,[(a,r["counts"],{k:r["arms"]["15m/25bps"][k] for k in ("completed","wins","profit_factor","net_r")}) for a,r in results.items()])


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage",choices=("development","transfer"))
    p.add_argument("--store",type=Path,required=True)
    a=p.parse_args()
    run(a.store.resolve(),a.stage)
