"""Replay first penetration of a posted opening-range limit with one-minute volume bounds."""
import argparse
import csv
import io
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zipfile import ZipFile

from paths import OUT, STORE
from data import atomic_json, checksum, claim_usage, materialize, read_json
from evaluation_replay import identity, market, packed
from pairs import score
from position_data import request
from us_open import QUARTER, data

RISK = 250.
MINUTE = 60
DAY = 86400


def minute_data(events, fetch):
    dest = OUT/"retest-train-inputs.json"
    registered = {r["urls"][0]:r for r in read_json(dest)["objects"]} if dest.exists() else {}
    if not fetch and not registered:
        raise ValueError("Restore the selected minute archives with --fetch")
    def load(event):
        at, symbol = event["at"],event["symbol"]
        day = datetime.fromtimestamp(at,timezone.utc).replace(hour=0,minute=0,second=0)
        end = day+timedelta(days=1)
        if not datetime(2025,1,1,tzinfo=timezone.utc) <= day < end <= datetime(2026,1,1,tzinfo=timezone.utc):
            raise ValueError("Retest archive outside the registered discovery range")
        claim_usage(STORE,"crypto",day.isoformat(),end.isoformat(),"development","evaluation-opening-range-retest")
        url = (f"https://data.binance.vision/data/futures/um/daily/klines/{symbol}/1m/"
               f"{symbol}-1m-{day:%Y-%m-%d}.zip")
        pin = registered[url]["sha256"] if registered else request(url+".CHECKSUM").decode().split()[0]
        obj = dict(venue="Binance",instrument=symbol,start=day.isoformat(),end_exclusive=end.isoformat(),
                   sha256=pin,urls=[url],path=None,hash_unit="archive")
        src = materialize(obj, STORE, fetch)
        bars = {}
        with ZipFile(src) as archive, archive.open(archive.namelist()[0]) as stream:
            for row in csv.reader(io.TextIOWrapper(stream)):
                if not row[0].isdigit():
                    continue
                t = int(row[0])//1000
                if at <= t <= at+22*QUARTER:
                    o,h,l,c,v,buy = (float(row[i]) for i in (1,2,3,4,5,9))
                    if t in bars or not 0<l<=min(o,c)<=max(o,c)<=h or not 0<=buy<=v:
                        raise ValueError("Invalid minute tape")
                    bars[t] = dict(o=o,h=h,l=l,volume=v,buy=buy)
        if sorted(bars)!=list(range(at,at+22*QUARTER+1,MINUTE)):
            raise ValueError(f"Missing execution minute for {symbol} {day.date()}")
        return at,symbol,obj,bars
    objects,observations = [],{}
    with ThreadPoolExecutor(5) as pool:
        for at,symbol,obj,bars in pool.map(load,events):
            objects.append(obj)
            observations[at,symbol]=bars
    if registered and objects!=list(registered.values()):
        raise ValueError("Selected source inventory differs")
    if not registered:
        atomic_json(dest,dict(objects=objects))
    return observations,dest


def resting(bars, tape, event, adverse, shallow=False):
    at, s, side = event["at"], event["symbol"], event["side"]
    limit, stop = event["limit"],event["stop"]
    fee, slip, extra = (.00075,.001,.0005) if adverse else (.0006,.0005,0.)
    target = limit+1.5*(limit-stop)
    stop_fill = stop*(1-side*(slip+extra))
    unit_risk = side*(limit-stop_fill)+fee*(limit+stop_fill)
    wanted = min(RISK/unit_risk, 250000./limit)
    penetration = 0 if shallow else (.0005 if adverse else .0001)
    fraction = .0025 if adverse else .01
    trigger = limit*(1-side*penetration)
    end = at+22*QUARTER
    inventory = funding = 0.
    filled_at = None
    for t in range(at+(QUARTER if adverse else 0),end+1,MINUTE):
        bar = bars[t]
        worst,best = (bar["l"],bar["h"]) if side==1 else (bar["h"],bar["l"])
        if filled_at is None:
            if t>=at+3*QUARTER:
                break
            if side*(worst-trigger)>0:
                continue
            aggressive_volume = bar["volume"]-bar["buy"] if side==1 else bar["buy"]
            inventory = wanted if shallow else min(wanted, aggressive_volume*fraction)
            if inventory<=0:
                continue
            filled_at=t
        elif t in tape.funding[s]:
            funding -= side*inventory*tape.mark[s][t]["o"]*tape.funding[s][t][1]
        if side*(bar["o"]-stop)<=0:
            raw, why, ended = bar["o"],"gap-stop",t
        elif t != filled_at and side*(bar["o"]-target)>=0:
            raw, why, ended = target,"target",t
        elif t==end:
            raw, why, ended = bar["o"],"session-close",t
        elif side*(worst-stop)<=0:
            raw, why, ended = stop,"stop",t+MINUTE
        elif t!=filled_at and side*(best-target)>=0:
            raw, why, ended = target,"target",t+MINUTE
        else:
            continue
        exit_fill = raw*(1-side*(slip+(extra if why.endswith("stop") else 0.)))
        fees = inventory*fee*(limit+exit_fill)
        slippage = inventory*abs(exit_fill-raw)
        pnl = side*inventory*(exit_fill-limit)-fees+funding
        return dict(at=at, ended=ended, symbol=s, side=side, filled_at=filled_at, wanted=wanted,
                    quantity=inventory, limit=limit, stop=stop, target=target, exit_price=exit_fill, reason=why,
                    gross=inventory*side*(raw-limit)/RISK, fees=fees/RISK, slippage=slippage/RISK,
                    funding=funding/RISK, cash=pnl, net=pnl/RISK)
    return dict(at=at, ended=at+3*QUARTER, symbol=s, side=side, filled_at=None, wanted=wanted, quantity=0.,
                limit=limit,stop=stop,target=target,reason="unfilled",gross=0.,fees=0.,slippage=0.,funding=0.,cash=0.,net=0.)


def run(fetch, inputs_only):
    source = OUT/"us-open-train.json.gz"
    decisions = read_json(source)["decisions"]["acceptance"]
    fifteen,_ = data("train",False)
    split = int(datetime(2025,7,1,tzinfo=timezone.utc).timestamp())
    events = []
    for day in decisions:
        if not day["offers"] or split<=day["open"]<split+3*DAY:
            continue
        event = day["offers"][0]
        bars = fifteen[event["symbol"]]
        bounds = [bars[day["open"]+j*QUARTER] for j in (0,1)]
        limit = max(r["h"] for r in bounds) if event["side"]==1 else min(r["l"] for r in bounds)
        events.append(dict(event,limit=limit))
    book,manifest = minute_data(events,fetch)
    if inputs_only:
        return
    tape,dates,src = market("train")
    scenario = {}
    for cost in ("base","adverse"):
        ledger = []
        for event in events:
            bars = book[event["at"],event["symbol"]]
            trade = resting(bars,tape,event,cost=="adverse")
            missed = (resting(bars,tape,event,True,shallow=True) if cost=="adverse" and not trade["quantity"] else None)
            ledger.append(dict(trade,shallow_touch=missed if missed and missed["quantity"] else None))
        fills = [r for r in ledger if r["quantity"]>0]
        totals = score(fills,dates[0])
        halves = [score([r for r in fills if a<=r["at"]<b],a)["mean"] for a,b in zip(dates,dates[1:])]
        penalty = sum(min(0,r["shallow_touch"]["net"]) for r in ledger if r["shallow_touch"])
        scenario[cost]=dict(score=totals,net_per_opportunity=totals["net"]/len(events),half_means=halves,
                            decisions=len(events),partial=sum(r["quantity"]<r["wanted"] for r in fills),
                            missed=len(events)-len(fills),shallow_touch_penalty_r=penalty,
                            bounded_net_r=totals["net"]+penalty,ledger=ledger)
        print(cost,len(events),totals["n"],round(totals["net"],2),round(totals["net"]+penalty,2),halves)
    base, adverse = scenario.values()
    s = base["score"]
    eligible = s["n"]>=30 and (s["pf"] or 0)>=1.1 and min(base["half_means"])>0 and s["drop_best"]>0 and adverse["bounded_net_r"]>0
    ident = identity([Path(__file__),Path(__file__).with_name("us_open.py"),Path(__file__).with_name("pairs.py"),
                      source,manifest,OUT/"RETEST.md"])
    packed(OUT/"retest-train.json.gz",dict(identity=ident,hourly_inputs=src,scenarios=scenario,eligible=eligible))
    print("eligible",eligible)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fetch",action="store_true")
    parser.add_argument("--inputs-only",action="store_true")
    args=parser.parse_args()
    run(args.fetch,args.inputs_only)
