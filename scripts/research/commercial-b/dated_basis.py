"""Equal-quantity spot and dated-future convergence with independently funded executable legs."""
import argparse
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pandas as pd

from acquire import HERE, checksum, read_json
from panel import DAY, FIVE, HOUR, read_archive, stamp
from profit_first import realized_risk
from run import write_gz
from spot_flow import COLS
from subscriber import local_day, result_stats


VALUE = 100_000.
YEAR = 365 * DAY
COLUMNS = ["open","high","low","close","quote_volume"]


def candles(store,record,*,spot_aggressor=False):
    columns=COLUMNS
    if record["kind"]=="spot5m":
        obj=store/"objects"/record["sha256"]
        if checksum(obj)!=record["sha256"]:
            raise ValueError("Changed spot object")
        with ZipFile(obj) as z:
            filename=record["url"].rsplit("/",1)[-1][:-4]+".csv"
            if z.namelist()!=[filename]:
                raise ValueError("Unexpected spot member")
            d=pd.read_csv(z.open(filename),header=None,names=COLS)
        scale=1000 if d.time.iloc[0]>10**14 else 1
        t=d.time//scale
        if not ((t*scale==d.time).all() and (d.end>=d.time).all() and (d.end<(t+FIVE)*scale).all()):
            raise ValueError("Misaligned spot clock")
        # The March 2023 trading interruption ended two spot bars early. A partial
        # candle cannot supply a full synchronized execution or observation window.
        full=d.end==(t+FIVE)*scale-1
        d,t=d.loc[full],t.loc[full]
        d=d.rename(columns={"quote":"quote_volume"})
        if spot_aggressor:
            if not d.buy_quote.between(0,d.quote_volume+1e-6).all():
                raise ValueError("Invalid aggressive spot volume")
            columns=[*COLUMNS,"buy_quote"]
    else:
        if spot_aggressor:
            raise ValueError("Aggressor volume requires a native spot archive")
        d=read_archive(store,record)
        t=d.open_time
        if not (d.close_time==t+FIVE-1).all():
            raise ValueError("Misaligned delivery clock")
    first=pd.Timestamp(record["month"]+"-01",tz="UTC")
    low,high=int(first.timestamp()*1000),int((first+pd.offsets.MonthBegin()).timestamp()*1000)
    if not (t.between(low,high-1).all() and (t%FIVE==0).all() and t.is_monotonic_increasing and t.is_unique):
        raise ValueError("Unexpected contract time range")
    frame=d[columns].set_axis(t)
    if not (np.isfinite(frame.to_numpy()).all() and (frame.low>0).all() and
            (frame.high>=frame[["open","close","low"]].max(axis=1)).all() and
            (frame.low<=frame[["open","close"]].min(axis=1)).all() and (frame.quote_volume>=0).all()):
        raise ValueError("Invalid contract prices or turnover")
    return frame


def hurdle(days):
    return 4*.0015 + .16*days/365 + .0025


def published(clock,books,delivery):
    spot,future=books
    for d in range(60,6,-1):
        at=delivery-d*DAY
        i=int((at-clock[0])//FIVE)
        if i<288:
            continue
        prior=slice(i-288,i)
        if any(not np.isfinite(b[prior]).all() or b[prior,4].sum()<1e6 or b[i-1,4]<=0 for b in books):
            continue
        cash,hedge=spot[i-1,3],future[i-1,3]
        premium=hedge-cash
        if premium/cash>=hurdle(d):
            width=max(.01*cash,premium)
            return dict(at=at,spot_reference=float(cash),future_reference=float(hedge),days_to_expiry=d,
                        minimum_premium=hurdle(d),spread_target=float(.25*premium),spread_stop=float(premium+width),
                        risk_dollars_per_unit=float(width),deadline=delivery-DAY)
    return None


def simulate(clock,books,setup,lag,stress):
    spot,future=books
    start=int((setup["at"]-clock[0])//FIVE)+lag//5
    expiry=int((setup["deadline"]-clock[0])//FIVE)
    if any(not np.isfinite(b[start]).all() or b[start,4]<VALUE for b in books):
        return dict(status="entry_liquidity_unobserved")
    # Closing spreads observed while an order is in transit also invalidate stale setups.
    first=int((setup["at"]-clock[0])//FIVE)
    pre=(future[first:start,3]-spot[first:start,3])
    if len(pre) and (not np.isfinite(pre).all() or any((b[first:start,4]<=0).any() for b in books)):
        return dict(status="pre_arrival_gap")
    if ((pre<=setup["spread_target"])|(pre>=setup["spread_stop"])).any():
        return dict(status="bracket_before_arrival")
    se=float(spot[start,1 if stress else 0])
    fe=float(future[start,2 if stress else 0])
    entry=fe-se
    if entry/se<setup["minimum_premium"] or entry>=setup["spread_stop"] or entry<=setup["spread_target"]:
        return dict(status="spread_unavailable_at_arrival")
    capital=se+fe
    receipt=dict(entry_at=int(clock[start]),spot_entry=se,future_entry=fe,gross_capital=capital)
    stale=longest=0
    for i in range(start,expiry):
        if any(not np.isfinite(b[i]).all() or b[i,4]<=0 for b in books):
            stale+=1
            longest=max(longest,stale)
            if stale>6:
                return dict(**receipt,status="open_monitor_gap",first_uncertain_at=int(clock[i-6]),max_stale_bars=longest)
            continue
        stale=0
        spread=future[i,3]-spot[i,3]
        if future[i,1]>=1.4*fe:
            reason="short_leg_guard"
        elif spread>=setup["spread_stop"]:
            reason="spread_stop"
        elif spread<=setup["spread_target"]:
            reason="spread_target"
        else:
            continue
        trigger=i+1
        break
    else:
        trigger,reason=expiry,"scheduled_flatten"
    requested=trigger+lag//5
    for k in range(requested,min(len(clock),requested+4)):
        if all(np.isfinite(b[k]).all() and b[k,4]>=VALUE for b in books):
            break
    else:
        return dict(**receipt,status="exit_liquidity_unobserved",exit_reason=reason,max_stale_bars=longest)
    sx=float(spot[k,2 if stress else 0])
    fx=float(future[k,1 if stress else 0])
    gross=(sx-se)+(fe-fx)
    fee=(.0015 if stress else .0008)*(se+fe+sx+fx)
    # Stress bounds may use the last print in the execution bar.
    until=int(clock[k]+(FIVE if stress else 0))
    capital_charge=capital*(.08 if stress else .05)*(until-clock[start])/YEAR
    net=gross-fee-capital_charge
    return dict(**receipt,status=reason,trigger_at=int(clock[trigger]),until=until,spot_exit=sx,future_exit=fx,
                exit_wait_bars=k-requested,max_stale_bars=longest,gross=float(gross),total_fees=fee,
                financing=float(capital_charge),net_dollars=float(net),net_r=float(net/setup["risk_dollars_per_unit"]),
                capital_return=float(net/capital))


def run(store,stage):
    file=f"dated-{stage}-inputs.json"
    src=read_json(HERE/file)
    if src["protocol_sha256"]!=checksum(HERE/"NEW-EDGES.md"):
        raise ValueError("Protocol hash changed")
    sources=src["objects"]
    cases=[]
    for expiration in src["expiries"]:
        delivery=stamp(expiration)+8*HOUR
        first=delivery-61*DAY
        clock=np.arange(first,delivery,FIVE)
        for sym in ("BTCUSDT","ETHUSDT"):
            dated=f"{sym}_{expiration[2:].replace('-','')}"
            relevant=[r for r in sources if r["symbol"] in (dated,sym) and r["status"]=="verified" and
                      r["month"] in pd.period_range(pd.Timestamp(first,unit="ms"),expiration,freq="M").astype(str)]
            books=[]
            for instrument in (sym,dated):
                records=[r for r in relevant if r["symbol"]==instrument]
                if not records:
                    break
                t=pd.concat([candles(store,r) for r in records]).sort_index()
                if not t.index.is_unique:
                    raise ValueError("Duplicated contract prices")
                books.append(t.reindex(clock).to_numpy())
            case=dict(symbol=sym,contract=dated,delivery=expiration)
            if len(books)<2:
                case["status"]="source_unavailable"
            else:
                setup=published(clock,books,delivery)
                joint=np.isfinite(books[0][:,3])&np.isfinite(books[1][:,3])&(books[0][:,4]>0)&(books[1][:,4]>0)
                case["paired_active_5m"]=int(joint.sum())
                case["status"]="setup" if setup else "no_threshold_crossing"
                if setup:
                    case.update(setup=setup,arms={f"{lag}m/{cost}":simulate(clock,books,setup,lag,cost=="stress")
                               for lag in (0,5,15) for cost in ("base","stress")})
            cases.append(case)
    arms={}
    start="2023-01" if stage=="development" else "2025-01"
    end="2024-12" if stage=="development" else "2026-09"
    for lag in (0,5,15):
        for cost in ("base","stress"):
            key=f"{lag}m/{cost}"
            trials=[x["arms"][key] for x in cases if "arms" in x]
            trades=sorted((x for x in trials if "net_r" in x),key=lambda t:t["until"])
            net=[x["net_r"] for x in trades]
            monthly={str(m):0. for m in pd.period_range(start,end,freq="M")}
            for t in trades:
                monthly[local_day(t["until"])[:7]]+=t["net_r"]
            arms[key]=dict(**result_stats(net),**realized_risk(net),monthly_r=monthly,
                           statuses=dict(Counter(x["status"] for x in trials)),
                           equal_gross_capital_returns=[t["capital_return"] for t in trades])
    receipt=dict(input_sha256=checksum(HERE/file),cases=cases,arms=arms,transport_delivered=None)
    write_gz(HERE/f"dated-{stage}.json.gz",receipt)
    r=arms["15m/stress"]
    print(stage,Counter(c["status"] for c in cases),{k:r[k] for k in ("completed","wins","net_r","profit_factor","statuses")},flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage",choices=("development","transfer"))
    p.add_argument("--store",type=Path,required=True)
    a=p.parse_args()
    run(a.store.resolve(),a.stage)
