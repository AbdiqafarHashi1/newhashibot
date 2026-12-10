"""Replay the frozen BNB channel without refitting on the older bull and bear market."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import pandas as pd

from dated_contracts import archive_job, frame
from standalone_data import OUTPUT, Q, STORE
from standalone import DAY, RISK, score
from slow_and_rates import crossings, daily_state, trend_trade
from data import atomic_json, claim_usage, materialize, read_json
from evaluation_replay import HOUR, identity, packed
from position_data import request

SYMBOL="BNBUSDT"
START="2020-10-01T00:00:00Z"
END="2023-10-01T00:00:00Z"


def sources():
    claim_usage(STORE,"crypto",START,END,"development","evaluation-frozen-BNB-older")
    path=OUTPUT/"bnb-history-inputs.json"
    if path.exists():
        return read_json(path)
    jobs=[(SYMBOL,kind,step,d.strftime("%Y-%m")) for d in pd.date_range(START,END,freq="MS",inclusive="left")
          for kind,step in (("klines","15m"),("klines","1h"),("markPriceKlines","1h"),("fundingRate",""))]
    with ThreadPoolExecutor(8) as pool:
        records=list(pool.map(archive_job,jobs))
    if any(r["status"]!="observed" for r in records):
        raise ValueError("Missing historical BNB input")
    atomic_json(path,records)
    return records


def matched_long(t,adverse):
    fee,slip,extra=(.00075,.001,.0005) if adverse else (.0006,.0005,0.)
    s=t["side"]
    closing=slip+(extra if t["reason"].endswith("stop") else 0.)
    opening=t["entry"]/(1+s*slip)
    raw=t["exit"]/(1-s*closing)
    entry=opening*(1+slip)
    exit_price=raw*(1-closing)
    return (t["quantity"]*(exit_price-entry-fee*(exit_price+entry))+t["funding"]*s)/RISK


def run():
    refs=sources()
    def load(kind,step):
        return pd.concat([frame(r) for r in refs if (r["kind"],r["step"])==(kind,step)]).sort_index()
    panel=load("klines","15m")
    hourly=load("klines","1h")
    marks=load("markPriceKlines","1h")
    payments=load("fundingRate","")
    a,b=[int(pd.Timestamp(d).timestamp()) for d in (START,END)]
    gaps={}
    for name,data,h in (("price_15m",panel,Q),("price_1h",hourly,HOUR),("mark_1h",marks,HOUR)):
        gaps[name]=sorted(set(range(a,b,h))-set(data.index))
        if data.index.has_duplicates:
            raise ValueError("Duplicated BNB price clock")
    repairs_path=OUTPUT/"bnb-history-mark-days.json"
    if repairs_path.exists():
        repairs=read_json(repairs_path)
    else:
        repairs=[]
        for day in sorted({t//DAY*DAY for t in gaps["mark_1h"]}):
            d=pd.Timestamp(day,unit="s",tz="UTC")
            name=f"BNBUSDT-1h-{d:%Y-%m-%d}.zip"
            url="https://data.binance.vision/data/futures/um/daily/markPriceKlines/BNBUSDT/1h/"+name
            digest,filename=request(url+".CHECKSUM").decode().split()
            if filename.lstrip("*")!=name or len(digest)!=64:
                raise ValueError("Invalid daily mark checksum")
            obj=dict(instrument=SYMBOL,kind="markPriceKlines",step="1h",venue="Binance",data_type="markPriceKlines",
                     start=d.isoformat(),end_exclusive=(d+pd.Timedelta(days=1)).isoformat(),path=None,
                     hash_unit="archive",sha256=digest,urls=[url])
            materialize(obj,STORE,fetch=True)
            repairs.append(obj)
        atomic_json(repairs_path,repairs)
    if repairs:
        supplements=pd.concat([frame(r) for r in repairs])
        missing=gaps["mark_1h"]
        if set(missing)-set(supplements.index):
            raise ValueError("Daily marks do not cover the incomplete monthly archives")
        marks=pd.concat([marks,supplements.loc[missing]]).sort_index()
    tape=SimpleNamespace(trade={SYMBOL:hourly.to_dict("index")},mark={SYMBOL:marks.to_dict("index")},
                         funding={SYMBOL:{t:(int(row.interval_h),row.rate) for t,row in payments.iterrows()}})
    if gaps["price_15m"] or gaps["price_1h"] or len(marks)!=(b-a)//HOUR:
        raise ValueError("Incomplete BNB archive: "+str({k:(len(v),v[:4]) for k,v in gaps.items()}))
    state=daily_state(tape,SYMBOL)
    levels=state.to_dict("index")
    prices=panel.to_dict("index")
    results={}
    for name,lo,hi in (("2021","2021-01-01","2022-01-01"),("2022","2022-01-01","2023-01-01"),
                       ("2023","2023-01-01","2023-10-01"),("continuous","2021-01-01","2023-10-01")):
        start,end=[int(pd.Timestamp(x,tz="UTC").timestamp()) for x in (lo,hi)]
        events=crossings(panel,state,start,end)
        result={}
        for cost in ("base","adverse"):
            trades=[]
            available=start
            for e in events:
                if e["at"]>=available:
                    t=trend_trade(e,SYMBOL,prices,levels,tape,end,cost=="adverse")
                    if isinstance(t,dict):
                        available=t["ended"]
                        trades.append(t)
            result[cost]=dict(trades=trades,score=score(trades),
                time_exposed=sum(t["ended"]-t["opened"] for t in trades)/(end-start),
                same_clock_long_r=sum(matched_long(t,cost=="adverse") for t in trades))
        results[name]=result
    src=[Path(__file__),Path(__file__).with_name("dated_contracts.py"),Path(__file__).with_name("slow_and_rates.py"),
         Path(__file__).with_name("standalone.py"),OUTPUT/"BNB_CONFIRM.md",OUTPUT/"bnb-history-inputs.json",repairs_path,OUTPUT/"slow-freeze.json"]
    packed(OUTPUT/"bnb-history.json.gz",dict(identity=identity(src),monthly_gaps=gaps,payments=len(payments),result=results))
    print([(k,r["base"]["score"]["n"],round(r["base"]["score"]["net_r"],2),round(r["adverse"]["score"]["net_r"],2))
           for k,r in results.items()],flush=True)


if __name__=="__main__":
    run()
