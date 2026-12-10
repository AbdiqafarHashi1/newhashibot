"""One shared, fixed-risk two-phase account for the two transferable standalone methods."""
import argparse
from bisect import bisect_left
from collections import Counter, defaultdict
from dataclasses import dataclass
from math import isclose
from pathlib import Path

import numpy as np
import pandas as pd

from paths import OUT as PREVIOUS
from dated_contracts import frame
from standalone_data import OUTPUT, bars, manifest
from standalone import DAY, RISK
from slow_and_rates import crossings, daily_state, trend_trade
from evaluation_replay import HOUR, identity, market, packed, read_json

Q = 900
CAPITAL = 25000.
TREND = "channel-55"
LAUNCH = "hedge-access"
ARMS = {TREND:(TREND,), LAUNCH:(LAUNCH,), "both":(TREND,LAUNCH)}
# Cumulative realized cash, adverse equity, close mark equity, executable liquidation and remaining quantity.
CASH, LOW, MARK, LIQ, LEFT, CAN_FLATTEN = range(6)


@dataclass
class Offer:
    family: str
    symbol: str
    signal: int
    at: int
    path: object
    key: str


def trace(trade, family, costs, prices, marks, funding):
    side, qty, entry, at = (trade[k] for k in ("side","quantity","entry","opened"))
    fee = .00075 if costs=="adverse" else .0006
    slip = ({TREND:.001, LAUNCH:.0035} if costs=="adverse" else {TREND:.0005, LAUNCH:.0015})[family]
    if family==TREND:
        t = trade["ended"] if trade["reason"]=="gap-stop" else trade["ended"]-Q
        fills = {t:(qty,trade["exit"])}
        funding_cash = {t:-side*qty*mark*rate for t,(mark,rate) in funding.items() if at < t <= trade["ended"]}
    else:
        fills = {f["bar"]:(f["quantity"],f["fill"]) for f in trade["exits"]}
        funding_cash = {f[0]:f[4] for f in trade["payments"]}
    last = max(fills)
    cash, left = -qty*entry*fee, qty
    curve = np.zeros(((last-at)//Q+1,6))
    for i,t in enumerate(range(at,last+1,Q)):
        bar = prices[t]
        hour = marks.get(t//HOUR*HOUR)
        traded_low = bar["l"] if side>0 else bar["h"]
        observed = [traded_low]
        if hour and t%HOUR==0:
            observed.append(hour["o"])
        if hour and (t+Q)%HOUR==0:
            observed.append(hour["c"])
        bound = min(observed) if side>0 else max(observed)
        cash += funding_cash.get(t,0.)
        worst = cash+side*left*(bound-entry)
        if t in fills:
            size,px = fills[t]
            cash += size*(side*(px-entry)-fee*px)
            left = max(0.,left-size)
        close = bar["c"]
        mid = hour["c"] if hour and (t+Q)%HOUR==0 else close
        out = close*(1-side*slip)
        flat = cash+left*(side*(out-entry)-fee*out)
        marked = cash+left*side*(mid-entry)
        used = (qty if t==at else 0.) + (fills[t][0] if t in fills else 0.)
        can_flatten = left<=1e-9 or family==TREND or left+used<=.005*bar["v"]
        curve[i] = (cash,min(worst,cash if left<1e-9 else marked),marked,flat,left,can_flatten)
    if not isclose(cash,trade["cash"],abs_tol=1e-5) or left>qty*1e-8:
        raise ValueError(f"Fixed standalone cash differs from trade path {family} {trade['symbol']} {at}")
    return curve


def books(window):
    pieces = ("train","internal") if window=="benchmark" else ("prior",)
    tape,(start,_,end), archive_id = market(window)
    sites = [bars(manifest(w),"BNBUSDT") for w in pieces]
    prices = pd.concat(sites)
    prices = prices[~prices.index.duplicated(keep="last")].sort_index()
    levels = daily_state(tape,"BNBUSDT")
    events = crossings(prices,levels,start,end)
    bnb = prices.to_dict("index")
    state = levels.to_dict("index")
    cash = {t:(tape.mark["BNBUSDT"][t]["o"],r[1]) for t,r in tape.funding["BNBUSDT"].items()}
    offers = {c:defaultdict(list) for c in ("base","adverse")}
    source = [OUTPUT/"PRODUCT_FIT.md",Path(__file__),Path(__file__).with_name("slow_and_rates.py"),
              Path(__file__).with_name("listing_study.py"),Path(__file__).with_name("listing_marks.py")]
    def add(f,s,e,c,tr,path=None):
        at = e["at"]+(Q if c=="adverse" else 0)
        if path is not None and tr["opened"]!=at:
            raise ValueError("Entry clock differs from its offer")
        key = f"{f}/{s}/{e['at']}"
        offers[c][e["at"]].append(Offer(f,s,e["at"],at,path,key))
    for c in offers:
        for e in events:
            tr = trend_trade(e,"BNBUSDT",bnb,state,tape,end,c=="adverse")
            path = trace(tr,TREND,c,bnb,tape.mark["BNBUSDT"],cash) if isinstance(tr,dict) else None
            add(TREND,"BNBUSDT",e,c,tr,path)
    for w in pieces:
        result, input_file = [OUTPUT/f"listings-{w}{k}.json.gz" for k in ("","-inputs")]
        packet, objects = read_json(result),read_json(input_file)["objects"]
        source.extend((result,input_file,OUTPUT/f"{w}-inputs.json"))
        original = packet["cells"][LAUNCH]
        trades = {}
        for c,cell in original.items():
            trades[c] = {t["symbol"]:t for t in cell["trades"]}
        daily = {}
        if w=="internal":
            completed, mark_file = OUTPUT/"listings-internal-completed.json.gz",OUTPUT/"listings-internal-daily-marks.json"
            source.extend((completed,mark_file))
            daily = read_json(mark_file)
            for c,v in read_json(completed)["reconciled"][LAUNCH].items():
                trades[c].update({t["symbol"]:t for t in v["additional_trades"]})
        elif any(v["unresolved"] for v in original.values()):
            raise ValueError("Unresolved launch position")
        for s,r in packet["cases"].items():
            e = r["events"].get(LAUNCH)
            if not isinstance(e,dict):
                if w=="train" and e=="end-of-study":
                    raise ValueError("Check launch opportunities crossing the development split")
                continue
            quotes, marks = {},{}
            for obj in objects:
                if s!=obj["instrument"] or obj["status"]!="observed" or obj["kind"]=="fundingRate":
                    continue
                (quotes if obj["kind"]=="klines" else marks).update(frame(obj).to_dict("index"))
            for obj in daily.values():
                if obj["instrument"]==s:
                    marks.update(frame(obj).to_dict("index"))
            for c in offers:
                tr = trades[c].get(s)
                path = trace(tr,LAUNCH,c,quotes,marks,{}) if tr else None
                add(LAUNCH,s,e,c,tr,path)
    # Stable, declared symbol priority. Never choose a trade by its future cash.
    for clock in offers.values():
        for group in clock.values():
            group.sort(key=lambda e:(e.family,e.symbol))
    dates_file = PREVIOUS/f"swing-{window}-guarded-base.json.gz"
    source.append(dates_file)
    dates = read_json(dates_file)["cohorts"]["rotating"]
    return offers, dates, end, source, archive_id


def purchase(clock, dates, start, end, families):
    active, pending, phases, entries = {},{},[],[]
    skips = Counter()
    closed = prior_cash = anchor = prior_equity = CAPITAL
    min_cushion, min_static = 1e9,1e9
    failure = None
    ready = t = start
    while t<end:
        if not active and not pending and t not in clock:
            j = bisect_left(dates,t)
            if j==len(dates):
                break
            next_offer = dates[j]
            if next_offer//DAY>t//DAY or next_offer%DAY==0:
                anchor = closed
            t = next_offer
            if t>=end:
                break
        if t%DAY==0:
            anchor = prior_cash
        for opt in clock.get(t,()):
            f = opt.family
            if f not in families:
                continue
            if t<ready or f in pending or f in active:
                skips["busy-or-review"] += 1
                continue
            reserved = RISK*(len(active)+len(pending)+1)+125
            if prior_equity-reserved < max(.9*CAPITAL,.95*anchor):
                skips["stop-budget"] += 1
                continue
            pending[f] = opt
        for f,opt in list(pending.items()):
            if opt.at!=t:
                continue
            del pending[f]
            if opt.path is None:
                skips["unfilled"] += 1
                continue
            active[f] = opt
            entries.append([opt.key,t,len(phases)+1])
        total_cash = total_low = total_mark = total_liq = closed
        done = []
        can_flatten = True
        for f,opt in active.items():
            idx = (t-opt.at)//Q
            row = opt.path[idx]
            total_cash += row[CASH]
            total_low += row[LOW]
            total_mark += row[MARK]
            total_liq += row[LIQ]
            can_flatten = can_flatten and row[CAN_FLATTEN]
            if idx==len(opt.path)-1:
                done.append((f,row[CASH]))
        if t%DAY==0:
            # A quarter brackets 00:05. Use the stricter of the two observable balance anchors.
            anchor = max(anchor,total_cash)
        min_cushion = min(min_cushion,total_low-.95*anchor)
        min_static = min(min_static,total_low-.90*CAPITAL)
        if total_low<=.90*CAPITAL or total_low<=.95*anchor:
            failure = dict(at=t+Q,reason="static" if total_low<=.90*CAPITAL else "daily",
                           bounded_equity=total_low,anchor=anchor,close_mark=total_mark)
            prior_equity = total_mark
            break
        for f,value in done:
            closed += value
            del active[f]
        target = CAPITAL*(1.08 if not phases else 1.05)
        if can_flatten and total_liq+1e-8>=target:
            at = t+Q
            phases.append(dict(at=at,liquidation=total_liq,open_positions=len(active)))
            closed = total_cash = total_mark = anchor = CAPITAL
            pending.clear()
            active.clear()
            if len(phases)==2:
                prior_equity = total_liq
                break
            ready = at+HOUR
        prior_cash, prior_equity = total_cash,total_mark
        t += Q
    return dict(start=start,phases=phases,entries=entries,skipped=dict(skips),failure=failure,
                min_daily_headroom=min_cushion if entries else 1250.,min_static_headroom=min_static if entries else 2500.,
                last_mark=prior_equity,open_at_end=len(active))


def run(window):
    offers, dates,end,files,archive_id = books(window)
    results = {}
    for arm,families in ARMS.items():
        results[arm] = {}
        for c,clock in offers.items():
            filtered = {t:vs for t,items in clock.items() if (vs:=[v for v in items if v.family in families])}
            sorted_dates = sorted(filtered)
            cases = [purchase(filtered,sorted_dates,t,end,families) for t in dates]
            fast = sum(len(r["phases"])==2 and r["phases"][1]["at"]<=r["start"]+30*DAY for r in cases)
            completed = sum(len(r["phases"])==2 for r in cases)
            failed = sum(r["failure"] is not None for r in cases)
            results[arm][c] = dict(cases=cases,full=completed,by30=fast,failed=failed,
                                   unresolved=len(cases)-completed-failed)
            print(window,arm,c,len(cases),completed,fast,failed,flush=True)
    ident = identity(files)
    ident["archive_inputs"] = archive_id
    packed(OUTPUT/f"account-{window}.json.gz",dict(identity=ident,end=end,results=results))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--window",choices=("benchmark","prior"),required=True)
    run(p.parse_args().window)
