"""Replay announced limit orders with explicit pre-arrival misses, reference locks and expiry."""
import argparse
from collections import Counter
from itertools import product
from pathlib import Path

import numpy as np

from acquire import HERE, checksum, read_json
from panel import FIVE, HOUR, load_panel
from profit_first import LATER, admission, book, bootstrap, distance, locked, metrics, offers, prepared, tape_name
from profit_proposals import BLOCKS
from qualify import lock
from run import write_gz


def parameters():
    cfg = locked()
    families = {k:cfg[k] for k in ("economic","cadence","static")}
    families.update(basis=["basis_shock"], continuation=["swing_continuation"])
    return {f"{name}/{depth:g}R/{expiry}h":dict(name=name, families=members, depth=depth, expiry_hours=expiry)
            for name,members in families.items() for depth,expiry in product((.25,.5),(1,4))}


def limit_trade(bars, carry, tape_start, last, event, depth, expiry_hours, lag):
    at, side = event["at"], event["side"]
    risk = abs(event["price"] - event["stop"])
    stop, target = side * event["stop"], side * event["target"]
    entry = side * event["price"] - depth * risk
    penetration = entry - abs(entry) * .0005
    start = (at - tape_start) // FIVE
    requested = start + lag // 5
    cutoff = (last - tape_start) // FIVE
    expiry = min(start + 12 * expiry_hours, cutoff)
    horizon = min((event["deadline"] - tape_start) // FIVE, cutoff)
    def clock(idx):
        return int(tape_start + idx * FIVE)
    def status(reason, idx):
        return dict(status=reason, until=clock(idx))
    def touched(low, high):
        return (low <= penetration) | (high >= target) | ~np.isfinite(low) | ~np.isfinite(high)
    if not stop < penetration < entry < target or requested >= expiry:
        return status("expired_before_arrival", expiry)
    section = bars[start:expiry]
    low = side * section[:,2 if side==1 else 1]
    high = side * section[:,1 if side==1 else 2]
    invalid = ~np.isfinite(section).all(axis=1)
    crossed = np.flatnonzero(touched(low, high) | invalid)
    if not len(crossed):
        return status("order_expired" if expiry < cutoff else "order_censored", expiry)
    i = int(crossed[0])
    fill = start+i
    o = side * section[i,0]
    if invalid[i]:
        return status("pending_path_gap",horizon)
    if fill < requested:
        return status("invalidated_before_arrival" if low[i]<=stop else "target_before_arrival" if high[i]>=target
                      else "entry_before_arrival", fill+1)
    if o >= target:
        return status("target_before_fill", fill)
    if fill == requested and o <= stop:
        return status("invalidated_on_arrival", fill)
    if low[i] > penetration:
        return status("target_before_fill", fill+1)
    at_open = o <= penetration
    rows = bars[fill:horizon]
    adverse = side * rows[:,2 if side==1 else 1]
    favorable = side * rows[:,1 if side==1 else 2]
    stopped, targeted = adverse<=stop, favorable>=target
    # If the entry was intrabar the bar's high cannot prove a later target.
    uncertain_target = bool(targeted[0] and not at_open)
    targeted[0] = targeted[0] and at_open
    bad = ~np.isfinite(rows).all(axis=1)
    hit = np.flatnonzero(stopped | targeted | bad)
    j = int(hit[0]) if len(hit) else len(rows)-1
    receipt = dict(filled_at=clock(fill if at_open else fill+1), entry=float(side*entry),
                   entry_bar_open=clock(fill), entry_known_at=clock(fill if at_open else fill+1),
                   ambiguous_entry_bar=uncertain_target)
    if bad[j]:
        return dict(**status("open_path_gap",horizon),**receipt)
    if stopped[j]:
        out, reason = min(stop,side*rows[j,0]), "stop"
    elif targeted[j]:
        out, reason = target, "target"
    elif horizon == (event["deadline"]-tape_start)//FIVE and clock(horizon)<last:
        out, reason = side*rows[j,3], "time_exit"
    else:
        return dict(**status("open_at_cutoff",horizon),**receipt)
    amounts = carry[fill+1:fill+j+1]
    if not np.isfinite(amounts).all():
        return dict(**status("funding_unknown",fill+j+1),**receipt)
    return dict(**status(reason,fill+j+1), **receipt, exit=float(side*out), ambiguous=bool(stopped[j] and targeted[j]),
                gross_r=float((out-entry)/risk), funding_r=float(side*amounts.sum()/risk),
                side_notional_r=float(side*(entry+out)/risk))


def market(store, fold):
    _, end, block = BLOCKS[fold]
    if block in ("adaptive","profit"):
        manifest = read_json(HERE/f"{block}-inputs.json")
    else:
        manifest = read_json(HERE/"spot-flow-inputs.json")[block]
    return load_panel(store,end,{**manifest,"archives":[r for r in manifest["archives"] if r["kind"]!="spot"]})


def run(store, fold, selected=None):
    source = offers(fold)
    tape = market(store,fold)
    variants = parameters()
    if selected:
        variants = {selected:variants[selected]}
    days = prepared(source)
    prices = {}
    portfolios = {}
    all_sources = {n:checksum(HERE/n) for n in (tape_name(fold),"profit-lock.json","PASSIVE.md")}
    if selected:
        all_sources["passive-lock.json"] = checksum(HERE/"passive-lock.json")
    for key, variant in variants.items():
        enabled = set(variant["families"])
        name = variant["name"]
        if name not in portfolios:
            base = admission(source["rows"],enabled)
            portfolios[name] = metrics(base,days,details=True)
        depth, expiry = variant["depth"], variant["expiry_hours"]
        geom = f"{depth:g}R/{expiry}h"
        if geom not in prices:
            prices[geom] = {}
        raw = []
        for e in source["rows"]:
            if e["family"] not in enabled:
                continue
            if e["id"] not in prices[geom]:
                arms = {str(d):limit_trade(tape.native[e["symbol"]], tape.funding[e["symbol"]], tape.start,
                                           source["last"], e, depth, expiry, d) for d in (0,5,15)}
                prices[geom][e["id"]] = arms
            raw.append({**e,"arrivals":prices[geom][e["id"]]})
        prepared({**source,"rows":raw})
        chosen = admission(raw,enabled)
        arms = {f"{d}m/{fee}bps":metrics(chosen,days,d,fee,details=True) for d in (0,5,15) for fee in (8,15)}
        stress = arms["15m/15bps"]
        delta = [stress["daily_exit_r"][d]-portfolios[name]["daily_exit_r"][d] for d in days]
        portfolios[key] = dict(variant=variant,ids=[r["id"] for r in chosen], arms=arms,
                               paired_r_per_day=float(np.mean(delta)), seven_day_paired_95=bootstrap(delta))
    return dict(fold=fold,sources=all_sources, order_paths=prices, books=portfolios, provider_delivered=None)


def select(store):
    results={}
    for fold in ("discovery","december"):
        result=run(store,fold)
        write_gz(HERE/f"passive-{fold}.json.gz",result)
        results[fold]=result["books"]
    def ordering(key):
        pair = [r[key]["arms"]["15m/15bps"] for r in results.values()]
        pfs = [v["profit_factor"] or 0. for v in pair]
        pos = all(v["expectancy_r"]>0 for v in pair)
        inc = all(r[key]["paired_r_per_day"]>0 for r in results.values())
        months = sum(x>0 for v in pair for x in v["monthly_r"].values())
        gap=max(distance(v["closed_per_day"]) for v in pair)
        joint=pos and min(pfs)>=1.5 and months==4 and gap==0
        return (not joint,not pos,not inc,-months,-min(1.5,*pfs),gap,
                max(v["closed_drawdown_r"] for v in pair),max(v["worst_loss_streak_r"] for v in pair),key)
    allowed=[]
    for key in parameters():
        a,b=(results[f][key]["arms"]["15m/15bps"] for f in ("discovery","december"))
        if a["completed"]+b["completed"]>=40 and b["completed"]>=10:
            allowed.append(key)
    if not allowed:
        raise ValueError("Insufficient observations for any comparator")
    chosen=min(allowed,key=ordering)
    receipt=dict(chosen=chosen, variants=len(parameters()),reason="registered comparison",
                 eligible_samples=len(allowed),joint=sum(not ordering(k)[0] for k in allowed),
                 sources={n:checksum(HERE/n) for n in ("PASSIVE.md","passive-discovery.json.gz","passive-december.json.gz")})
    lock(HERE/"passive-lock.json",receipt)
    print(receipt,flush=True)


def forward(store, fold):
    choice=read_json(HERE/"passive-lock.json")
    for name, digest in choice["sources"].items():
        if checksum(HERE/name)!=digest:
            raise ValueError("Changed conditional selection receipt")
    result=run(store,fold,choice["chosen"])
    write_gz(HERE/f"passive-{fold}.json.gz",result)
    arm=result["books"][choice["chosen"]]["arms"]["15m/15bps"]
    print(fold,{k:arm[k] for k in ("completed","closed_per_day","win_rate","profit_factor","expectancy_r","monthly_r")},flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage",choices=("select","forward"))
    parser.add_argument("--store",type=Path,required=True)
    parser.add_argument("--fold",choices=LATER)
    args=parser.parse_args()
    if args.stage=="select":
        select(args.store.resolve())
    elif args.fold:
        forward(args.store.resolve(),args.fold)
    else:
        parser.error("A forward fold is required")
