"""Cost both independently protected legs and unwind residual BTC exposure."""
import argparse
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from paths import OUT
from evaluation_replay import HOUR, digest, features, identity, market, packed
from data import atomic_json, checksum, read_json

BTC = "BTCUSDT"
DAY = 24*HOUR
MECHANISMS = ("leader", "carry", "reclaim")


def signals(panel, start, end):
    r = np.log(panel.p["close"]).diff()
    market_r = r[BTC]
    b = r.rolling(168).cov(market_r).div(market_r.rolling(168).var(), axis=0).clip(.25, 2.)
    residual = r-b.shift().mul(market_r, axis=0)
    vol = residual.rolling(168).std().shift().clip(lower=.0002)
    def strength(h):
        return residual.rolling(h).sum()/(np.sqrt(h)*vol)
    day, slow, shock, bounce = [strength(h) for h in (24, 120, 72, 6)]
    funding = panel.p["rate"].fillna(0).rolling(72).sum()
    carry = funding.sub(funding[BTC], axis=0)
    scores = {
        "leader": slow.where((slow.abs() >= 1.) & (slow*day > 0)),
        "carry": -carry.where((carry.abs() >= .0002) & (np.sign(carry)*shock > .75)),
        "reclaim": -shock.where((shock.abs() >= 1.25) & (np.sign(shock)*bounce < -.45)),
    }
    result = {k: [] for k in MECHANISMS}
    for t in range(start, end, DAY):
        last = t-HOUR
        for family, score in scores.items():
            choices = score.loc[last].drop(BTC).dropna()
            if choices.empty:
                continue
            s = choices.abs().idxmax()  # columns are alphabetic
            result[family].append(dict(at=t, symbol=s, side=int(np.sign(choices[s])), beta=float(b.at[last, s]),
                                        width=float(3*panel.atr.at[last, s]), hedge_width=float(3*panel.atr.at[last, BTC])))
    return result


@dataclass
class Leg:
    symbol: str
    side: int
    quantity: float
    width: float
    entry: float = 0.
    stop: float = 0.
    open: bool = False


def trade(tape, event, hours, adverse, hedged):
    fee, slip, stop_extra = (.00075, .001, .0005) if adverse else (.0006, .0005, 0.)
    start = event["at"] + (HOUR if adverse else 0)
    active = []
    budget = 0.
    for s, side, size, width in [(event["symbol"], event["side"], 1., event["width"]),
                                  (BTC, -event["side"], event["beta"], event["hedge_width"])][:2 if hedged else 1]:
        ref = tape.trade[s][start]["o"]
        entry = ref*(1+side*slip)
        stop = (entry-side*width)*(1-side*(slip+stop_extra))
        if min(stop, entry) <= 0:
            return None
        qty = size/entry
        budget += qty*(side*(entry-stop)+fee*(entry+stop))
        active.append(Leg(s, side, qty, width))
    pnl = fees = slippage = carry = 0.
    fills = []
    def enter(leg, raw, at):
        nonlocal pnl, fees, slippage
        leg.entry = raw*(1+leg.side*slip)
        leg.stop = leg.entry-leg.side*leg.width
        if leg.stop <= 0:
            return False
        leg.open = True
        cost = fee*leg.quantity*leg.entry
        pnl -= cost
        fees += cost
        slippage += leg.quantity*abs(leg.entry-raw)
        fills.append([at, leg.symbol, "enter", leg.entry, leg.quantity])
        return True
    def close(leg, raw, when, why, stopped=False):
        nonlocal pnl, fees, slippage
        price = raw*(1-leg.side*(slip+(stop_extra if stopped else 0.)))
        cost = fee*leg.quantity*price
        pnl += leg.quantity*leg.side*(price-leg.entry)-cost
        fees += cost
        slippage += leg.quantity*abs(price-raw)
        leg.open = False
        fills.append([when, leg.symbol, why, price, leg.quantity])
    reason = None
    for h in range(hours+1):
        at = start+h*HOUR
        bars = {leg.symbol: tape.trade[leg.symbol][at] for leg in active}
        for leg in active:
            if leg.open:
                rate = tape.funding[leg.symbol].get(at, (0, 0.))[1]
                cash = -leg.side*leg.quantity*tape.mark[leg.symbol][at]["o"]*rate
                pnl += cash
                carry += cash
        for leg in active:
            o = bars[leg.symbol]["o"]
            if leg.open and leg.side*(o-leg.stop) <= 0:
                close(leg, o, at, "gap-stop", True)
                reason = "stop"
        if reason or h == hours:
            for leg in active:
                if leg.open:
                    close(leg, bars[leg.symbol]["o"], at, reason or "time")
            terminal = at
            break
        for n, leg in enumerate(active):
            if h == int(adverse and n == 1):
                if not enter(leg, bars[leg.symbol]["o"], at):
                    reason = "invalid-hedge"
                    break
        for leg in active:
            bar = bars[leg.symbol]
            if leg.open and leg.side*(bar["l" if leg.side > 0 else "h"]-leg.stop) <= 0:
                close(leg, leg.stop, at+HOUR, "intrabar-stop", True)
                reason = "stop"
        if not any(leg.open for leg in active):
            terminal = at+HOUR
            break
        net_close = pnl
        for leg in active:
            if leg.open:
                price = bars[leg.symbol]["c"]*(1-leg.side*slip)
                net_close += leg.quantity*(leg.side*(price-leg.entry)-fee*price)
        if not reason and net_close >= 1.5*budget:
            reason = "target"
    return dict(at=event["at"], ended=terminal, symbol=event["symbol"], side=event["side"], beta=event["beta"],
                net=pnl/budget, fees=fees/budget, slippage=slippage/budget, funding=carry/budget,
                gross=(pnl+fees+slippage-carry)/budget, budget=budget, reason=reason or "time", fills=fills)


def score(trades, start):
    f = pd.DataFrame(trades)
    if f.empty:
        return dict(n=0, net=0., mean=0., pf=None, gross=0., fees=0., slippage=0., funding=0., drop_best=0.)
    loss = -f.net.clip(upper=0).sum()
    blocks = f.net.groupby((f.ended-start)//(30*DAY)).sum()
    return dict(n=len(f), net=float(f.net.sum()), mean=float(f.net.mean()),
                pf=float(f.net.clip(lower=0).sum()/loss) if loss else None,
                **{k: float(f[k].sum()) for k in ("gross", "fees", "slippage", "funding")},
                drop_best=float(f.net.sum()-blocks.max()))


def run(window):
    tape, dates, src = market(window)
    panel = features(tape)
    candidates = ([{"family": f, "hours": h} for f in MECHANISMS for h in (24, 72)] if window == "train"
                  else read_json(OUT/"pair-freeze.json")["candidates"])
    opportunity = signals(panel, dates[0], dates[-1])
    ident = identity([Path(__file__), OUT/"PAIRS.md"])
    ident.update(perpetual_inputs=src, dates=dates)
    rows = []
    for spec in candidates:
        family, h = spec["family"], spec["hours"]
        row = dict(id=digest(dict(identity=ident, candidate=spec)), candidate=spec, scores={}, trades={})
        for cost in ("base", "adverse"):
            paired, one_leg, halves = [], [], []
            for part, (start, end) in enumerate(zip(dates, dates[1:])):
                first = start+(72*HOUR if part or window == "internal" else 0)
                last_exit = first
                group = []
                for event in opportunity[family]:
                    t = event["at"]
                    if t < last_exit or t+(h+1)*HOUR >= end:
                        continue
                    pair = trade(tape, event, h, cost == "adverse", True)
                    if pair:
                        group.append(pair)
                        one_leg.append(trade(tape, event, h, cost == "adverse", False))
                        last_exit = pair["ended"]
                halves.append(score(group, start)["mean"])
                paired.extend(group)
            row["scores"][cost] = dict(pair=score(paired, dates[0]), one_leg=score(one_leg, dates[0]), halves=halves)
            row["trades"][cost] = dict(pair=paired, matched_one_leg=one_leg)
        b, a = row["scores"]["base"], row["scores"]["adverse"]["pair"]
        p = b["pair"]
        row["gate"] = p["n"] >= 30 and (p["pf"] or 0) >= 1.1 and min(b["halves"]) > 0 and p["drop_best"] > 0 and a["net"] > 0
        rows.append(row)
        print(window, family, h, p["n"], round(p["net"], 2), round(a["net"], 2), row["gate"], flush=True)
    path = OUT/f"pairs-{window}.json.gz"
    packed(path, dict(identity=ident, opportunities=opportunity, rows=rows))
    if window == "train":
        best = {}
        for r in sorted((r for r in rows if r["gate"]), key=lambda r: (-min(r["scores"]["base"]["halves"]),
                                                                         -r["scores"]["base"]["pair"]["pf"])):
            best.setdefault(r["candidate"]["family"], r["candidate"])
        atomic_json(OUT/"pair-freeze.json", dict(candidates=list(best.values()), development_sha256=checksum(path)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", required=True, choices=("train", "internal", "prior"))
    run(parser.parse_args().window)
