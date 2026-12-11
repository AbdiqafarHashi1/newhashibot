"""Cost both legs of a frozen market-neutral discovery rule on synchronized native bars."""
import argparse
from collections import Counter
from itertools import combinations, groupby
from pathlib import Path

import numpy as np

from acquire import HERE, checksum, read_json
from panel import DAY, FIVE, HOUR, load_panel, stamp
from run import write_gz
from subscriber import day_grid, local_day, result_stats

FROM, UNTIL = stamp("2025-06-01"), stamp("2025-09-01")
AGE = 24 * HOUR
TARGET = .85


def offers(tape):
    log_prices = np.log(tape.hours["close"])
    returns = log_prices.diff()
    ranked = []
    for a, b in combinations(sorted(tape.symbols), 2):
        x, y = log_prices[a], log_prices[b]
        rx, ry = returns[a], returns[b]
        beta = rx.rolling(120).cov(ry) / ry.rolling(120).var()
        corr = rx.rolling(120).corr(ry)
        # The same beta prices the entire historical spread and its one-hour confirmation.
        hx, hy = x.shift().rolling(72), y.shift().rolling(72)
        center = hx.mean() - beta * hy.mean()
        variance = hx.var() + beta**2 * hy.var() - 2 * beta * hx.cov(y.shift())
        sigma = np.sqrt(variance.where(variance > 0))
        z = (x - beta*y - center) / sigma
        rebound = (x.shift(-1) - beta*y.shift(-1) - center) / sigma
        observed = tape.observed[a] & tape.observed[b]
        valid = (observed & observed.shift(-1, fill_value=False) & corr.ge(.65) & beta.between(.4, 2.5)
                 & z.abs().ge(2) & (z * rebound > 0) & rebound.abs().ge(1)
                 & (z.abs() - rebound.abs()).ge(.15))
        for watch in x.index[valid.fillna(False)]:
            confirmed = int(watch + HOUR)
            if watch < FROM + DAY or confirmed >= UNTIL - DAY:
                continue
            ranked.append(dict(id=f"{a}/{b}/{watch}", a=a, b=b, watch=int(watch), at=confirmed,
                               price_a=float(tape.hours["close"].at[confirmed,a]),
                               price_b=float(tape.hours["close"].at[confirmed,b]),
                               beta=float(beta.at[watch]), score=float(corr.at[watch]*abs(z.at[watch])),
                               side=-int(np.sign(z.at[watch])), risk=max(.01,1.25*float(sigma.at[watch]))))
    return sorted(ranked, key=lambda e: (e["at"], -e["score"], e["a"], e["b"]))


def cost_pair(tape, e, side, minutes):
    start = (e["at"]-tape.start)//FIVE
    fill = start + minutes//5
    horizon = min(start + AGE//FIVE, (UNTIL-tape.start)//FIVE)
    a, b = tape.native[e["a"]][start:horizon+1], tape.native[e["b"]][start:horizon+1]
    anchor_a, anchor_b, beta, risk = (e[key] for key in ("price_a","price_b","beta","risk"))
    worst_a, worst_b = (2,1) if side==1 else (1,2)
    normal = lambda u,v: side*(u/anchor_a-1-beta*(v/anchor_b-1))
    occupied_until = tape.start + horizon*FIVE
    def missing(reason):
        return dict(status=reason, until=occupied_until)
    offset = fill-start
    if len(a) <= offset or len(b) <= offset:
        return missing("entry_gap")
    # Only completed bars prior to arrival can invalidate the published setup.
    if not np.isfinite(a[:offset]).all() or not np.isfinite(b[:offset]).all():
        return missing("gap_before_entry")
    pre_open = normal(a[:offset,0], b[:offset,0])
    if (pre_open >= TARGET*risk).any() or (normal(a[:offset,worst_a],b[:offset,worst_b]) <= -risk).any():
        return missing("invalidated_before_arrival")
    open_a,open_b = a[offset,0],b[offset,0]
    if not np.isfinite([open_a, open_b]).all():
        return missing("entry_gap")
    entry = normal(open_a,open_b)
    if max(abs(open_a/anchor_a-1),abs(open_b/anchor_b-1)) > .015 or abs(entry) > .25*risk:
        return missing("outside_pair_zone")
    complete = start+AGE//FIVE == horizon and len(a)>horizon-start and len(b)>horizon-start
    for n in range(offset,min(len(a),len(b),horizon-start+1)):
        u,v = a[n,0],b[n,0]
        if not np.isfinite([u,v]).all():
            return missing("open_gap")
        mark = normal(u,v)
        end = tape.start+(start+n)*FIVE
        if mark <= -risk:
            status,exit_value = "stop_gap",mark
        elif mark >= TARGET*risk:
            status,exit_value = "target",TARGET*risk
        elif n == horizon-start:
            if not complete:
                return missing("open_at_cutoff")
            status,exit_value = "time",mark
        else:
            if not np.isfinite(a[n]).all() or not np.isfinite(b[n]).all():
                return missing("open_path_gap")
            adverse = normal(a[n,worst_a],b[n,worst_b])
            if adverse > -risk:
                continue
            u,v = a[n,worst_a],b[n,worst_b]
            status,exit_value = "stop_bound",adverse
            end += FIVE
        carry_a = tape.funding[e["a"]][fill+1:start+n+1]
        carry_b = tape.funding[e["b"]][fill+1:start+n+1]
        if not np.isfinite(carry_a).all() or not np.isfinite(carry_b).all():
            return missing("funding_unknown")
        # Reference quantities are 1/anchor_a and beta/anchor_b, regardless of arrival price.
        return dict(status=status, until=end, entry_prices=[float(open_a),float(open_b)],
                    exit_marks=[float(u),float(v)], entered_at=tape.start+fill*FIVE,
                    gross_r=float((exit_value-entry)/risk),
                    funding_r=float(side*(carry_a.sum()/anchor_a-beta*carry_b.sum()/anchor_b)/risk),
                    side_notional_r=float(((open_a+u)/anchor_a+beta*(open_b+v)/anchor_b)/risk))
    return missing("open_at_cutoff")


def evaluate(tape, entries, direction):
    active = []
    days = dict.fromkeys(day_grid(FROM, UNTIL), 0)
    reasons = Counter()
    ledger = []
    for at,group in groupby(entries,key=lambda e:e["at"]):
        active = [p for p in active if p[0]>at]
        used = {symbol for _,pair in active for symbol in pair}
        selected = False
        for e in group:
            pair = {e["a"],e["b"]}
            if selected or len(active)>=3 or pair & used:
                reason = "one_per_hour" if selected else "slots" if len(active)>=3 else "asset_already_open"
                reasons[reason] += 1
                continue
            side = direction*e["side"]
            arrivals = {lag:cost_pair(tape,e,side,lag) for lag in (0,5,15)}
            active.append((arrivals[0]["until"],pair))
            days[local_day(at)] += 1
            selected = True
            ledger.append({**e,"side":side,"arrivals":arrivals})
    stats = {}
    for lag in (0,5,15):
        filled = [(local_day(e["at"])[:7],e["arrivals"][lag]) for e in ledger if "gross_r" in e["arrivals"][lag]]
        bycost = {}
        for bps in (8,15):
            values = [(month,r["gross_r"]-r["funding_r"]-bps/10_000*r["side_notional_r"]) for month,r in filled]
            bycost[bps] = dict(**result_stats([v for _,v in values]),
                              months={m:result_stats([v for month,v in values if month==m]) for m in sorted({m for m,_ in values})})
        stats[lag] = dict(costs=bycost,statuses=dict(Counter(e["arrivals"][lag]["status"] for e in ledger)))
    return dict(paired_confirmations=len(entries),admissions=len(ledger),per_nairobi_day=len(ledger)/len(days),
                selection_rejections=dict(reasons),daily=days,ledger=ledger,arrivals=stats,transport_delivered=None)


def main(store):
    scope=read_json(HERE/"spot-flow-inputs.json")["first"]
    tape=load_panel(store,"2025-09-01",{**scope,"archives":[r for r in scope["archives"] if r["kind"]!="spot"]})
    events=offers(tape)
    book=dict(inputs_sha256=checksum(HERE/"spot-flow-inputs.json"),from_utc=FROM,until_exclusive=UNTIL)
    for name,direction in (("convergence",1),("continuation",-1)):
        book[name]=evaluate(tape,events,direction)
        r=book[name]
        print(name,len(events),r["admissions"],r["per_nairobi_day"],r["arrivals"][15]["costs"][15]["win_rate"],
              r["arrivals"][15]["costs"][15]["profit_factor"],flush=True)
    write_gz(HERE/"pairs-discovery.json.gz",book)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store",required=True,type=Path)
    main(parser.parse_args().store)
