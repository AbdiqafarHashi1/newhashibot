"""Measure outright price discovery in a bounded historical cohort of contract launches."""
import argparse
from collections import Counter, defaultdict
from math import floor
from pathlib import Path

import pandas as pd

from dated_contracts import DAY, HOUR, Q, frame
from standalone_data import OUTPUT, PERIODS, bars, manifest
from standalone import RISK, score
from listing_data import census, inputs, witnesses
from data import atomic_json, checksum
from evaluation_replay import identity, market, packed, read_json

FAMILIES = ("hedge-access", "fading-demand", "sustained-demand")
MAX_SHARE = .005


def propose(family, first, end, cash, bars_by_time):
    horizon = DAY if family == "hedge-access" else 3*DAY
    at = first + horizon
    if at + 7*DAY + Q >= end:
        return "end-of-study"
    eligible = witnesses(cash, at, before=first-7*DAY if family == "hedge-access" else None)
    if not eligible:
        return "missing-prior-cash"
    segment = [bars_by_time.get(t) for t in range(first, at, Q)]
    if any(b is None for b in segment):
        return "incomplete-observation"
    if segment[-1]["quote"] <= 0:
        return "no-recent-turnover"
    def day(rows):
        usd = sum(r["quote"] for r in rows)
        units = sum(r["v"] for r in rows)
        return usd, usd/units if units else 0.
    v1, p1 = day(segment[:DAY//Q])
    v3, p3 = day(segment[-DAY//Q:])
    if not p1 or not p3:
        return "zero-day-volume"
    if family == "hedge-access":
        if v1 < 25e6:
            return "turnover"
        trailing = segment[-12*HOUR//Q:]
    else:
        if v3 < 10e6:
            return "turnover"
        if not (p3 < p1 and v3 < v1 if family == "fading-demand" else p3 >= 1.1*p1 and v3 > v1):
            return "price-and-turnover"
        trailing = segment[-DAY//Q:]
    side = 1 if family == "sustained-demand" else -1
    stop = min(b["l"] for b in trailing)*.998 if side == 1 else max(b["h"] for b in trailing)*1.002
    return dict(at=at, end=at+7*DAY, first=first, side=side, stop=stop, last=segment[-1]["c"],
                prior_volume=segment[-1]["v"], day1_usd=v1, last_day_usd=v3, day1_vwap=p1, last_day_vwap=p3,
                cash_witnesses=[[c["venue"],c["pair"],c["since"]] for c in eligible])


def vwap(bar):
    p = bar["quote"]/bar["v"]
    if not bar["l"]*(1-1e-5) <= p <= bar["h"]*(1+1e-5):
        raise ValueError("Reported VWAP outside exchange range")
    return p


def execute(event, symbol, rows, rates, marks, period_end, adverse):
    fee, slip, extra = (.00075,.0035,.0025) if adverse else (.0006,.0015,0.)
    at = event["at"] + (Q if adverse else 0)
    side, stop, reference = event["side"], event["stop"], event["last"]
    bar = rows.get(at)
    if not bar or bar["v"] <= 0 or bar["quote"] <= 0:
        return "no-entry-prints"
    if side*(bar["o"]-stop) <= 0:
        return "opening-past-stop"
    reference_fill = reference*(1+side*slip)
    stopped = stop*(1-side*(slip+extra))
    risk = side*(reference_fill-stopped)+fee*(reference_fill+stopped)
    if risk <= 0:
        raise ValueError("Invalid pre-trade risk")
    grid = 25/reference
    wanted = floor(min(RISK/risk,25000/reference,MAX_SHARE*event["prior_volume"])/grid)*grid
    qty = min(wanted, floor(MAX_SHARE*bar["v"]/grid)*grid)
    if qty <= 0:
        return "below-research-lot"
    entry_raw = vwap(bar)
    entry = entry_raw*(1+side*slip)
    open_qty = qty
    exits, payments = [], []
    gross = funding = 0.
    fees, friction = qty*entry*fee, qty*abs(entry-entry_raw)
    triggered = None
    last_settlement = at
    outcome = dict(symbol=symbol, signal_at=event["at"], opened=at, side=side, stop=stop, quantity=qty,
                   requested=wanted, initial_risk=qty*risk, entry_volume=bar["v"], entry=entry, entry_vwap=entry_raw,
                   exits=exits, payments=payments)
    def unresolved(reason,t):
        return dict(outcome, unresolved=reason, checked_at=t, residual=open_qty,
                    cash_before_residual=gross-fees-friction+funding)
    for t in range(at,min(period_end,event["end"]+DAY),Q):
        if t > at and t in rates:
            settlement = rates[t]
            # Gaps longer than the exchange-reported interval imply a missing debit or credit.
            if t-last_settlement > max(8*HOUR if last_settlement == at else 0, settlement["interval_h"]*HOUR):
                return unresolved("funding-clock-gap",t)
            if t not in marks:
                return unresolved("missing-funding-mark",t)
            payment = -side*open_qty*marks[t]["o"]*settlement["rate"]
            payments.append([t,open_qty,marks[t]["o"],settlement["rate"],payment])
            funding += payment
            last_settlement = t
        if t-last_settlement > 8*HOUR:
            return unresolved("funding-clock-gap",t)
        b = rows.get(t)
        if not b or b["v"] <= 0 or b["quote"] <= 0:
            return unresolved("unobservable-open-position",t)
        subsequent = triggered is not None
        if subsequent:
            raw = vwap(b)
            timing = "participation"
        elif side*(b["o"]-stop) <= 0:
            triggered, raw, timing = "gap-stop", b["o"], "open"
        elif t >= event["end"]:
            triggered, raw, timing = "time", b["o"], "open"
        elif side*((b["l"] if side == 1 else b["h"])-stop) <= 0:
            triggered, raw, timing = "stop", stop, "within-quarter"
            if t == at:
                raw = min(raw,entry_raw) if side == 1 else max(raw,entry_raw)
        else:
            continue
        filled = min(open_qty, MAX_SHARE*b["v"])
        if filled <= 0:
            continue
        px = raw*(1-side*(slip+(extra if triggered.endswith("stop") else 0.)))
        exits.append(dict(bar=t,timing=timing,raw=raw,fill=px,quantity=filled,volume=b["v"]))
        gross += side*filled*(raw-entry_raw)
        fees += filled*px*fee
        friction += filled*abs(px-raw)
        open_qty -= filled
        if open_qty <= qty*1e-12:
            cash = gross-fees-friction+funding
            return dict(outcome, ended=t+(0 if timing=="open" else Q), reason=triggered, gross=gross, fees=fees,
                        slippage=friction, funding=funding, cash=cash, net=cash/RISK)
    return unresolved("exit-residual-at-boundary",min(period_end,event["end"]+DAY))


def btc_control(trade, btc, tape, adverse):
    fee, slip, extra = (.00075,.0035,.0025) if adverse else (.0006,.0015,0.)
    at, side = trade["opened"], trade["side"]
    entry = vwap(btc[at])*(1+side*slip)
    qty = trade["quantity"]*trade["entry"]/entry
    pnl = -qty*entry*fee
    last = at
    remaining = qty
    for fill in trade["exits"]:
        t = fill["bar"]
        for f in range(last+Q,t+1,Q):
            if f in tape.funding["BTCUSDT"]:
                pnl -= side*remaining*tape.mark["BTCUSDT"][f]["o"]*tape.funding["BTCUSDT"][f][1]
        last = t
        b = btc[t]
        ref = {"open":b["o"], "within-quarter":b["c"], "participation":vwap(b)}[fill["timing"]]
        price = ref*(1-side*(slip+(extra if trade["reason"].endswith("stop") else 0.)))
        units = qty*fill["quantity"]/trade["quantity"]
        pnl += units*(side*(price-entry)-price*fee)
        remaining -= units
    return pnl


def run(window):
    families = FAMILIES if window=="train" else read_json(OUTPUT/"listings-freeze.json")["transfer"]
    source, cap = inputs(window), census(window)
    end, start = cap["end"], cap["start"]
    tape, _, archive_digest = market(window)
    btc = bars(manifest(window),"BTCUSDT").to_dict("index")
    by_symbol = defaultdict(list)
    for r in source["objects"]:
        if r["status"] == "observed":
            by_symbol[r["instrument"]].append(r)
    cases = {}
    cells = {f:{c:dict(trades=[],skipped=Counter(),unresolved=[]) for c in ("base","adverse")} for f in families}
    for r in cap["launches"]:
        s = r["symbol"]
        note = cases[s] = {"catalog_since":r["since"], "events":{}}
        if r["excluded"] or source["first_archives"][s].get("excluded"):
            note["excluded"] = r["excluded"] or source["first_archives"][s]["excluded"]
            continue
        def load(kind):
            parts = [frame(o) for o in by_symbol[s] if o["kind"]==kind]
            return pd.concat(parts).sort_index() if parts else pd.DataFrame()
        quotes = load("klines")
        if quotes.empty or quotes[quotes.v>0].empty:
            note["excluded"] = "missing-first-print"
            continue
        first = int(quotes[quotes.v>0].index[0])
        note["first"] = first
        if abs(first//DAY-r["since"]//DAY)>2 or not start<=first<end:
            note["excluded"] = "first-print-disagrees"
            continue
        rows = quotes.to_dict("index")
        events = {f:propose(f,first,end,r["cash"],rows) for f in families}
        note["events"] = events
        if any(isinstance(e,dict) for e in events.values()):
            rates, marks = load("fundingRate").to_dict("index"), load("markPriceKlines").to_dict("index")
        for family,event in events.items():
            for cost,cell in cells[family].items():
                if isinstance(event,str):
                    cell["skipped"][event] += 1
                    continue
                trade = execute(event,s,rows,rates,marks,end,cost=="adverse")
                if isinstance(trade,str):
                    cell["skipped"][trade] += 1
                elif "unresolved" in trade:
                    cell["unresolved"].append(trade)
                else:
                    trade["matched_btc_cash"] = btc_control(trade,btc,tape,cost=="adverse")
                    cell["trades"].append(trade)
    for costs in cells.values():
        for cell in costs.values():
            cell["score"] = score(cell["trades"])
            cell["matched_btc_cash"] = sum(t["matched_btc_cash"] for t in cell["trades"])
    docs=[OUTPUT/"LISTINGS.md", OUTPUT/f"listings-{window}-inputs.json.gz",OUTPUT/f"listings-{window}-census.json.gz",
          OUTPUT/f"{window}-inputs.json", Path(__file__), Path(__file__).with_name("listing_data.py"),
          Path(__file__).with_name("dated_contracts.py"),Path(__file__).with_name("standalone.py")]
    if window!="train":
        docs.append(OUTPUT/"listings-freeze.json")
    ident = identity(docs)
    ident["archive_inputs"] = archive_digest
    path = OUTPUT/f"listings-{window}.json.gz"
    packed(path,dict(identity=ident,start=start,end=end,cases=cases,cells=cells))
    if window=="train":
        passed = [f for f,costs in cells.items() if all(c["score"]["cash"]>0 for c in costs.values())]
        atomic_json(OUTPUT/"listings-freeze.json",dict(discovery_sha256=checksum(path),transfer=passed))
    print(window,[(f,[(c,x["score"]["n"],round(x["score"]["net_r"],2),len(x["unresolved"])) for c,x in cs.items()])
                  for f,cs in cells.items()],flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", choices=PERIODS, required=True)
    run(parser.parse_args().window)
