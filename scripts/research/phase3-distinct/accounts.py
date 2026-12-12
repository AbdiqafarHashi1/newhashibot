"""Matched native-unit Personal books and predeclared VIP books; no broker authority."""
from __future__ import annotations
import argparse
from collections import Counter, defaultdict
import gzip
import itertools
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd

from market import Panel, REPORT, ROOT, SYMBOLS, stamp, MINUTE
from execution import QuoteTape, conversion, metrics
from study import save, encode, fingerprint, BLOCKS

CONTROL = "forex.custom-replacement-gold-rsi-h1-v1"


def frozen_books(lock):
    nominees = [n["configuration"]["id"] for n in lock["nominees"] if n["disposition"] == "DEVELOPMENT_NOMINEE"]
    books = [{"id":"CONTROL","strategies":[CONTROL]}]
    books += [{"id":"ALONE:"+n,"strategies":[n]} for n in nominees]
    books += [{"id":"CONTROL_PLUS:"+n,"strategies":[CONTROL,n]} for n in nominees]
    books += [{"id":"CONTROL_PLUS_ALL","strategies":[CONTROL,*nominees]}]
    return books


def price_candidates(events_by_id, tapes, configs, cost, delay):
    priced, blocked = {}, {}
    for identifier, events in events_by_id.items():
        if identifier not in configs:
            continue
        trades, why = [], Counter()
        for event in events:
            if not stamp("2025-02-01") <= event["at"] < stamp("2025-09-01"):
                continue
            trade, reason = tapes[event["symbol"]].settle(event,cost,delay)
            if reason:
                why[reason] += 1
            else:
                trade["candidate_id"] = identifier + ":" + str(event["at"]) + ":" + event["symbol"]
                trades.append(trade)
        priced[identifier], blocked[identifier] = trades, dict(why)
    return priced, blocked


def portfolio_candidates(book, priced, start, end):
    return sorted([t for identifier in book["strategies"] for t in priced.get(identifier,[])
                   if start <= t["start"] < end and t["deadline"] <= end],
                  key=lambda t:(t["start"],0 if t["configuration"]==CONTROL else 1,t["configuration"],t["symbol"]))


def admitted_signal_book(candidates, slots=2):
    """Subscriber opportunity book; no hindsight used to decide whether a position is occupied."""
    admitted, active, blocked = [], [], Counter()
    for trade in candidates:
        now = trade["start"]
        active = [t for t in active if t.get("end",float("inf")) > now]
        if any(t["status"]=="UNRESOLVED" and t.get("unresolved_at",float("inf")) <= now for t in active):
            blocked["unresolved_position"] += 1
        elif len(active)>=slots:
            blocked["slots_full"] += 1
        elif any(t["symbol"]==trade["symbol"] for t in active):
            blocked["same_symbol"] += 1
        elif trade["symbol"]!="XAUUSD" and any(t["symbol"]!="XAUUSD" for t in active):
            blocked["overlapping_usd_fx_leg"] += 1
        else:
            active.append(trade);admitted.append(trade)
    return admitted,dict(blocked)


def personal_book(candidates, initial, risk_pct, slots, start, end):
    """Chronological cash/observed-close marks with actual standard-lot flooring and commission."""
    by_start=defaultdict(list)
    clock={start,end}
    for trade in candidates:
        by_start[trade["start"]].append(trade)
        clock.add(trade["start"])
        clock.update(t for t,_ in trade["mark_path"] if start<=t<=end)
        if "end" in trade:clock.add(trade["end"])
        if "unresolved_at" in trade:clock.add(trade["unresolved_at"])
    # Calendar observations carry a flat account unchanged; missing live marks remain explicit.
    for day in pd.date_range(pd.Timestamp(start,unit="ms",tz="UTC"),pd.Timestamp(end,unit="ms",tz="UTC"),freq="D"):
        clock.add(int(day.timestamp()*1000))
    balance=float(initial);peak=float(initial);max_dd=0.0;halted=False;uncertain=False
    active=[];closed=[];admitted=[];blocked=Counter();curve=[];entry_costs=0.0

    def mark_equity():
        value=balance
        for p in active:
            t=p["trade"];q=p["mark"];contract=100 if t["symbol"]=="XAUUSD" else 100000
            value += p["lots"]*(t["side"]*(q-t["entry"])*contract*conversion(t["symbol"],q)-t.get("commission_per_lot",7 if t["cost"]=="ordinary" else 10)/2)
        return value

    for now in sorted(clock):
        if not start<=now<=end:continue
        for p in active[:]:
            t=p["trade"]
            if t.get("end",float("inf"))<=now:
                pnl=t["net_per_lot"]*p["lots"]
                balance += pnl+p["entry_commission"]
                closed.append({"candidate_id":t["candidate_id"],"configuration":t["configuration"],"symbol":t["symbol"],"start":t["start"],"end":t["end"],"lots":p["lots"],"pnl":pnl,"netR":t["netR"],"risk_money":p["risk_money"]})
                active.remove(p)
            elif now in p["marks"]:
                p["mark"]=p["marks"][now]
            if t.get("unresolved_at",float("inf"))<=now:
                uncertain=True
        equity=mark_equity();peak=max(peak,equity);max_dd=max(max_dd,100*(peak-equity)/peak)
        if equity<=peak*.8:halted=True
        for t in by_start.get(now,[]):
            if halted:blocked["twenty_percent_peak_stop"]+=1;continue
            if uncertain:blocked["unresolved_position"]+=1;continue
            if len(active)>=slots:blocked["slots_full"]+=1;continue
            if any(p["trade"]["symbol"]==t["symbol"] for p in active):blocked["same_symbol"]+=1;continue
            if t["symbol"]!="XAUUSD" and any(p["trade"]["symbol"]!="XAUUSD" for p in active):blocked["overlapping_usd_fx_leg"]+=1;continue
            equity=mark_equity()
            contract=100 if t["symbol"]=="XAUUSD" else 100000
            notional=contract*t["entry"]*conversion(t["symbol"],t["entry"])
            margin_per_lot=notional/100
            used=sum(p["margin"] for p in active)
            risk_budget=equity*risk_pct/100
            # The whole book cannot reserve more than the configured slot risk or the peak-stop cushion.
            risk_budget=min(risk_budget,max(0,equity-peak*.8-sum(p["risk_money"] for p in active)))
            by_risk=risk_budget/t["risk_per_lot"]
            by_margin=max(0,equity*.30-used)/margin_per_lot
            lots=math.floor((min(by_risk,by_margin)+1e-12)*100)/100
            if lots<.01:
                blocked["below_minimum_lot_by_risk" if by_risk<.01 else "below_minimum_lot_by_margin"]+=1;continue
            commission=(t.get("commission_per_lot",7 if t["cost"]=="ordinary" else 10)/2)*lots
            balance-=commission;entry_costs+=commission
            entry_mark=t["entry"]-t["side"]*(t["entry_slippage"]+t["entry_spread"])
            active.append({"trade":t,"lots":lots,"marks":dict(t["mark_path"]),"mark":entry_mark,
                           "risk_money":t["risk_per_lot"]*lots,"margin":margin_per_lot*lots,"entry_commission":commission})
            admitted.append(t["candidate_id"])
            equity=mark_equity();peak=max(peak,equity);max_dd=max(max_dd,100*(peak-equity)/peak)
        curve.append((now,mark_equity(),balance))
    times=np.array([r[0] for r in curve]);equities=np.array([r[1] for r in curve])
    def eq(at):return float(equities[max(0,int(np.searchsorted(times,at,side="right"))-1)])
    months=[]
    boundaries=pd.date_range("2025-02-01","2025-09-01",freq="MS",tz="UTC")
    for a,b in zip(boundaries[:-1],boundaries[1:]):
        lo,hi=int(a.timestamp()*1000),int(b.timestamp()*1000)
        if lo<start or hi>end:continue
        opening,closing=eq(lo),eq(hi)
        months.append({"month":a.strftime("%Y-%m"),"returnPct":100*(closing/opening-1),"openingEquity":opening,"closingEquity":closing})
    rolling=[]
    for day in pd.bdate_range(pd.Timestamp(start,unit="ms",tz="UTC"),pd.Timestamp(end,unit="ms",tz="UTC")-pd.Timedelta(days=90)):
        a=int(day.timestamp()*1000);b=a+90*24*60*MINUTE
        rolling.append({"start":day.strftime("%Y-%m-%d"),"returnPct":100*(eq(b)/eq(a)-1)})
    positive=sum(max(0,t["pnl"]) for t in closed);negative=-sum(min(0,t["pnl"]) for t in closed)
    return {"initial":initial,"riskPct":risk_pct,"slots":slots,"finalBalance":balance,"finalObservedEquity":eq(end),
            "returnPct":100*(eq(end)/initial-1),"maxObservedDrawdownPct":max_dd,"peakStop":halted,
            "dataReconciliationRequired":uncertain,"openPositions":len(active),"closedTrades":len(closed),
            "entries":len(admitted),"profitFactor":positive/negative if negative else None,
            "netWinRatePct":100*sum(t["pnl"]>0 for t in closed)/len(closed) if closed else None,
            "months":months,"monthly30PctCount":sum(m["returnPct"]>=30 for m in months),
            "rolling90DayCount":len(rolling),"doubling90DayCount":sum(r["returnPct"]>=100 for r in rolling),
            "best90DayPct":max((r["returnPct"] for r in rolling),default=None),
            "worst90DayPct":min((r["returnPct"] for r in rolling),default=None),
            "blocked":dict(blocked),"admitted":admitted,"closed":closed,
            "dailyObservedEquity":[{"date":d.strftime("%Y-%m-%d"),"equity":eq(int(d.timestamp()*1000))} for d in pd.date_range(pd.Timestamp(start,unit="ms",tz="UTC"),pd.Timestamp(end,unit="ms",tz="UTC"),freq="D")],
            "limits":["Observed M5-close drawdown and exact modeled stop settlements; intrabar combined equity is not reconstructed",
                      "1:100 margin and 0.01-lot filters are declared scenarios, not target-broker historical terms",
                      "No subscription fee or deposits; incomplete positions remain explicitly unresolved"]}


def main():
    p=argparse.ArgumentParser();p.add_argument("--data",type=Path,default=ROOT/".tmp/phase3-distinct/data");p.add_argument("--out",type=Path,default=REPORT);a=p.parse_args()
    lock=json.loads((a.out/"frozen-selection.json").read_text());books=frozen_books(lock)
    with gzip.open(a.out/"frozen-events.json.gz","rt") as f:events=json.load(f)
    panel=Panel(a.data);tapes={s:QuoteTape(s,panel.frames[s]) for s in SYMBOLS}
    ids={i for b in books for i in b["strategies"]};save(a.out/"frozen-portfolios.json",{"selectionHash":lock["selectionHash"],"books":books,"booksHash":fingerprint(books)})
    vip=[];personal=[];all_priced={};all_vip={}
    for cost,delay in itertools.product(("ordinary","adverse"),(0,5,15)):
        priced,blocked=price_candidates(events,tapes,ids,cost,delay)
        all_priced[cost+":"+str(delay)]={"trades":priced,"blocked":blocked}
        for book in books:
            for block,(first,last) in BLOCKS.items():
                start,end=stamp(first),stamp(last)
                candidates=portfolio_candidates(book,priced,start,end)
                admitted,why=admitted_signal_book(candidates,2)
                vip.append({"book":book["id"],"block":block,"cost":cost,"delayMinutes":delay,
                            **metrics(admitted,start,end),"blocked":why,
                            "filledByStrategy":dict(Counter(t["configuration"] for t in admitted)),
                            "coverage":{"nairobiClock":"Africa/Nairobi","includeZeroWeekdays":True,"referenceSymbols":SYMBOLS,"actualDeliveries":None}})
                all_vip[book["id"]+":"+block+":"+cost+":"+str(delay)]=[t["candidate_id"] for t in admitted]
            if delay==0:
                candidates=portfolio_candidates(book,priced,stamp("2025-02-01"),stamp("2025-09-01"))
                for capital,risk,slots in itertools.product((500,5000,25000),(.5,1.,2.),(1,2)):
                    personal.append({"book":book["id"],"cost":cost,**personal_book(candidates,capital,risk,slots,stamp("2025-02-01"),stamp("2025-09-01"))})
        print(encode({"book_cost_delay_done":cost+":"+str(delay),"vipRows":len(vip),"personalRows":len(personal)}),flush=True)
    save(a.out/"vip-portfolios.json",{"schema":"phase3-distinct-vip/v1","booksHash":fingerprint(books),"results":vip,"qualification":"NONE"})
    save(a.out/"personal-portfolios.json.gz",{"schema":"phase3-distinct-personal/v1","booksHash":fingerprint(books),"results":personal,"qualification":"NONE"})
    with gzip.GzipFile(filename=str(a.out/"priced-candidates.json.gz"),mode="wb",mtime=0) as f:f.write(encode(all_priced).encode())
    with gzip.GzipFile(filename=str(a.out/"vip-admissions.json.gz"),mode="wb",mtime=0) as f:f.write(encode(all_vip).encode())


if __name__=="__main__":main()
