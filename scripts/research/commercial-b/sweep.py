"""Test quote replenishment against the same confirmed aggressive sweep using recorded bid and ask size."""
import argparse
from collections import Counter
from pathlib import Path

import numpy as np
import pandas as pd

from acquire import HERE, checksum, read_json
from panel import DAY, FIVE, HOUR, load_panel, stamp
from quote_audit import quotes, score, valid_quotes
from run import write_gz
from subscriber import result_stats


def trade_buckets(path,symbol,start):
    gross=np.zeros(288)
    signed=np.zeros(288)
    count=np.zeros(288)
    previous=0
    cols=["exchange","symbol","timestamp","local_timestamp","side","price","amount"]
    for frame in pd.read_csv(path,usecols=cols,chunksize=250_000):
        time=frame.local_timestamp.to_numpy()
        if not (frame.exchange.eq("binance-futures").all() and frame.symbol.eq(symbol).all() and
                frame.side.isin(["buy","sell"]).all() and frame.price.gt(0).all() and frame.amount.gt(0).all() and
                np.isfinite(frame[["price","amount","timestamp","local_timestamp"]]).all().all() and
                np.all(np.diff(time)>=0) and time[0]>=previous):
            raise ValueError(f"Invalid trade feed {path.name}")
        previous=time[-1]
        valid=(time>=start)&(time<start+DAY*1000)&(np.abs(time-frame.timestamp.to_numpy())<=2_000_000)
        indices=(time[valid]-start)//(FIVE*1000)
        notional=(frame.price*frame.amount).to_numpy()[valid]
        side=np.where(frame.side.to_numpy()[valid]=="buy",1.,-1.)
        gross+=np.bincount(indices,weights=notional,minlength=288)
        signed+=np.bincount(indices,weights=notional*side,minlength=288)
        count+=np.bincount(indices,minlength=288)
    return gross,signed,count


def quote_buckets(q,valid,start):
    # Evaluate once per second on the receiver clock; the close sample precedes the next decision.
    clock=np.arange(start+999_999,start+DAY*1000,1_000_000,dtype=np.int64)
    times=q["local_timestamp"]
    idx=times.searchsorted(clock,side="right")-1
    safe=np.maximum(idx,0)
    fresh=(idx>=0)&(clock-times[safe]<=2_000_000)&valid[safe]
    def grid(value):
        return np.where(fresh,value[safe],np.nan).reshape(288,300)
    mid=grid((q["bid_price"]+q["ask_price"])/2)
    def depth(which):
        last=grid(q[which+"_price"]*q[which+"_amount"])[:,-60:]
        ready=np.isfinite(last).sum(axis=1)>=48
        values=np.full(288,np.nan)
        values[ready]=np.nanmedian(last[ready],axis=1)
        return values
    return mid[:,0],mid[:,-1],np.isfinite(mid).sum(axis=1)>=240,depth("bid"),depth("ask")


def screens(q,valid,trades,tape,symbol,date):
    day=stamp(date)
    opened,closed,complete,bid,ask=quote_buckets(q,valid,day*1000)
    gross,signed,count=trades
    events=[]
    known=0
    for i in range(13,288-24-1):
        sweep=i-1
        prior=slice(sweep-12,sweep)
        if not (complete[sweep-12:i+1].all() and (count[sweep-12:i+1]>0).all() and
                np.isfinite([opened[sweep],closed[sweep],closed[i]]).all()):
            continue
        known+=1
        impulse=closed[sweep]-opened[sweep]
        flow=signed[sweep]/gross[sweep]
        if abs(flow)<=.35 or gross[sweep]<=1.5*np.median(gross[prior]) or impulse*flow<=0:
            continue
        side=-int(np.sign(flow))
        if side*(closed[i]-closed[sweep])<.25*abs(impulse):
            continue
        depth=bid if side==1 else ask
        if not np.isfinite([depth[sweep],depth[i]]).all():
            continue
        at=day+(i+1)*FIVE
        j=(at-tape.start)//FIVE
        recent=tape.native[symbol][j-12:j]
        if len(recent)!=12 or not np.isfinite(recent).all():
            continue
        ref=float(closed[i])
        risk=max(.008*ref,2*float(np.median(recent[:,1]-recent[:,2])))
        event=dict(signal_id=f"sweep/{symbol}/{at}",symbol=symbol,side=side,confirmed_at=at,watch_at=at-FIVE,
                   price=ref,stop=ref-side*risk,target=ref+side*1.25*risk,entry_min=ref-.35*risk,entry_max=ref+.35*risk,
                   replenished=bool(depth[i]>=1.5*depth[sweep]),arrivals={str(k):{} for k in (0,5,15)})
        results={k:score(q,event,date,k,tape.funding[symbol],tape.start,horizon_hours=2,valid=valid) for k in (0,5,15)}
        event["arrivals"]=results
        events.append(event)
    return known,events


def main(store):
    pins={r["symbol"]+"/"+r["date"]:r for r in read_json(HERE/"quote-inputs.json")}
    tape_first=load_panel(store,"2025-12-01")
    later=read_json(HERE/"spot-flow-inputs.json")["later"]
    tape_later=load_panel(store,"2026-03-01",{**later,"archives":[r for r in later["archives"] if r["kind"]!="spot"]})
    samples=[]
    for r in read_json(HERE/"sweep-inputs.json"):
        day,symbol=r["date"],r["symbol"]
        quote=pins[symbol+"/"+day]
        record=dict(day=day,symbol=symbol,trade_status=r["status"],quote_status=quote["status"],observable_windows=0,events=[])
        if r["status"]=="verified" and quote["status"]=="verified":
            n=f"{day}-{symbol}.csv.gz"
            qp,tp=store/"quote-audit"/n,store/"sweep-trades"/n
            if checksum(qp)!=quote["sha256"] or checksum(tp)!=r["sha256"]:
                raise ValueError(f"Changed source {n}")
            q=quotes(qp,symbol,day)
            tr=trade_buckets(tp,symbol,stamp(day)*1000)
            tape=tape_first if day<"2025-12-01" else tape_later
            record["observable_windows"],record["events"]=screens(q,valid_quotes(q),tr,tape,symbol,day)
        samples.append(record)
    books={}
    for strategy in ("sweep_control","sweep_replenished"):
        accepted=[]
        for sample in samples:
            until=0
            for e in sample["events"]:
                if strategy=="sweep_replenished" and not e["replenished"] or e["confirmed_at"]<until:
                    continue
                accepted.append(e)
                reference=e["arrivals"][0]
                until=(reference["closed_local_us"]+999)//1000 if "closed_local_us" in reference else e["confirmed_at"]+2*HOUR
        arms={}
        for lag in (0,5,15):
            rows=[e["arrivals"][lag] for e in accepted]
            arms[lag]=dict(statuses=dict(Counter(r["status"] for r in rows)),costs={
                bps:result_stats([r["net_r"][str(bps)] for r in rows if "net_r" in r]) for bps in (5,15)})
        books[strategy]=dict(ids=[e["signal_id"] for e in accepted],arms=arms)
        stress=arms[15]["costs"][15]
        print(strategy,len(accepted),stress["completed"],stress["wins"],stress["win_rate"],stress["profit_factor"],stress["expectancy_r"],flush=True)
    write_gz(HERE/"sweep-quotes.json.gz",dict(inputs={f:checksum(HERE/f) for f in ("sweep-inputs.json","quote-inputs.json")},
        contract_days=samples,strategies=books,calendar_frequency=None,connected_delivery=None))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store",type=Path,required=True)
    main(parser.parse_args().store)
