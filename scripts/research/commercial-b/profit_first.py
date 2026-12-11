"""Profit-first selection, actual cross-sleeve arbitration and realized-month accounting."""
import argparse
from collections import Counter, defaultdict
from datetime import date, timedelta
import gzip
import hashlib
from itertools import combinations
import json
from pathlib import Path

import numpy as np

from acquire import HERE, checksum, read_json
from panel import DAY, HOUR
from profit_proposals import BLOCKS, configurations, proposal_tape
from qualify import lock
from run import write_gz
from subscriber import local_day, result_stats


STATIC = ("crowd_unwind", "oi_absorption", "spot_breadth")
LATER = ("winter", "spring", "summer", "autumn")


def book(name):
    return json.loads(gzip.decompress((HERE / name).read_bytes()))


def tape_name(fold):
    return f"profit-{fold}-tape.json.gz"


def offers(fold):
    receipt = book(tape_name(fold))
    for name, digest in receipt["sources"].items():
        if checksum(HERE / name) != digest:
            raise ValueError("Changed market-input manifest")
    return receipt


def calendars(start, end):
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    return [(first + timedelta(days=i)).isoformat() for i in range((last - first).days)]


def admission(rows, families):
    enabled, occupied = set(families), {}
    prior_hour, sides, symbols = None, set(), set()
    selected = []
    for row in rows:
        if row["family"] not in enabled:
            continue
        at, symbol, side = row["at"], row["symbol"], row["side"]
        hour = at // HOUR
        if hour != prior_hour:
            prior_hour = hour
            sides.clear()
            symbols.clear()
        if side in sides or symbol in symbols or at < occupied.get(symbol, 0):
            continue
        occupied[symbol] = row["arrivals"]["0"]["until"]
        sides.add(side)
        symbols.add(symbol)
        selected.append(row)
    return selected


def realized_risk(values):
    if not values:
        return dict(longest_loss_streak=0, worst_loss_streak_r=0., closed_drawdown_r=0., payoff_ratio=None)
    gains, losses = [], []
    equity = peak = drawdown = streak_loss = worst_run = 0.
    consecutive = longest = 0
    for net in values:
        equity += net
        peak = max(peak, equity)
        drawdown = max(drawdown, peak - equity)
        if net < 0:
            losses.append(-net)
            consecutive += 1
            streak_loss -= net
            longest = max(longest, consecutive)
            worst_run = max(worst_run, streak_loss)
        else:
            if net > 0:
                gains.append(net)
            consecutive = 0
            streak_loss = 0
    payoff = (sum(gains) / len(gains)) / (sum(losses) / len(losses)) if gains and losses else None
    return dict(longest_loss_streak=longest, worst_loss_streak_r=worst_run,
                closed_drawdown_r=drawdown, payoff_ratio=payoff)


def prepared(tape):
    days = calendars(tape["start"], tape["end_exclusive"])
    for row in tape["rows"]:
        row["day"] = local_day(row["at"])
        for arm in row["arrivals"].values():
            if "gross_r" in arm and arm["until"] < tape["last"]:
                arm["exit_day"] = local_day(arm["until"])
    return days


def metrics(rows, days, delay=15, cost=15, details=False):
    selected = sorted(((r["arrivals"][str(delay)], r["id"]) for r in rows
                       if "exit_day" in r["arrivals"][str(delay)]), key=lambda x: (x[0]["until"], x[1]))
    daily = {day: 0. for day in days}
    monthly = {day[:7]: 0. for day in days}
    values = []
    for arm, _ in selected:
        value = arm["gross_r"] - arm["funding_r"] - cost / 10000 * arm["side_notional_r"]
        values.append(value)
        day = arm["exit_day"]
        daily[day] += value
        monthly[day[:7]] += value
    stats = dict(**result_stats(values), **realized_risk(values), monthly_r=monthly, admissions=len(rows),
                 admissions_per_day=len(rows) / len(days), closed_per_day=len(values) / len(days),
                 zero_admission_days=len(days) - len({r["day"] for r in rows}))
    if details:
        entries = Counter(r["day"] for r in rows)
        stats.update(daily_exit_r=daily, daily_admissions={d:entries[d] for d in days},
                     statuses=dict(Counter("open_at_cutoff" if "gross_r" in a and "exit_day" not in a else a["status"]
                                           for r in rows for a in [r["arrivals"][str(delay)]])),
                     by_family=dict(Counter(r["family"] for r in rows)),
                     gross_r=sum(a["gross_r"] for a, _ in selected),
                     funding_r=sum(a["funding_r"] for a, _ in selected),
                     cost_r=sum(cost / 10000 * a["side_notional_r"] for a, _ in selected),
                     ids_sha256=hashlib.sha256("\n".join(r["id"] for r in rows).encode()).hexdigest())
    return stats


def distance(rate):
    return max(0., 4 - rate, rate - 5)


def economics(row):
    pair = [row[k] for k in ("discovery", "december")]
    rates = [v["closed_per_day"] for v in pair]
    pfs = [v["profit_factor"] or 0. for v in pair]
    worst_gap = max(map(distance, rates))
    positive = all(v["expectancy_r"] > 0 for v in pair)
    positive_months = sum(x > 0 for v in pair for x in v["monthly_r"].values())
    joint = positive and min(pfs) >= 1.5 and worst_gap == 0 and positive_months == 4
    return (not joint, not positive, -positive_months, -min(1.5, *pfs), worst_gap,
            max(v["closed_drawdown_r"] for v in pair), max(v["worst_loss_streak_r"] for v in pair),
            -min(v["expectancy_r"] for v in pair), len(row["families"]), row["families"])


def original_trials():
    rows = []
    names = [*(f"g{i}-discovery.json.gz" for i in range(1, 7)), "spot-flow-discovery.json.gz", "inventory-discovery.json.gz"]
    for name in names:
        for entry in book(name)["rows"]:
            res = entry["result"]
            arm = res["arms"]["15"]["costs"]["15"]
            rows.append(dict(trial=entry["trial"], config=entry["candidate"], source=name, closes=res["completed"],
                             wins=arm["wins"], profit_factor=res["profit_factor"], expectancy_r=res["expectancy_r"],
                             monthly_r={m: v["net_r"] for m,v in arm["months"].items()}))
    return dict(sources={n:checksum(HERE/n) for n in names}, rows=rows)


def selection():
    baseline = original_trials()
    write_gz(HERE / "profit-retrospective.json.gz", baseline)
    names = sorted(configurations())
    tapes = {f: offers(f) for f in ("discovery", "december")}
    days = {f: prepared(t) for f, t in tapes.items()}
    portfolios = []
    for size in range(1, len(names) + 1):
        for members in combinations(names, size):
            row = dict(families=list(members))
            for f, t in tapes.items():
                row[f] = metrics(admission(t["rows"], members), days[f])
            portfolios.append(row)
    allowed = [r for r in portfolios if r["discovery"]["completed"] + r["december"]["completed"] >= 40 and r["december"]["completed"] >= 10]
    if not allowed:
        raise ValueError("No diagnostic has the registered minimum comparative evidence")
    economic = min(allowed, key=economics)
    cadence = min(allowed, key=lambda r: (max(distance(r[k]["closed_per_day"]) for k in ("discovery","december")), economics(r)))
    write_gz(HERE / "profit-selection.json.gz", portfolios)
    selected = dict(economic=economic["families"], cadence=cadence["families"], static=list(STATIC),
                    input_count=len(names), portfolios=len(portfolios), comparative_samples=len(allowed),
                    joint=sum(not economics(r)[0] for r in allowed),
                    sources={n:checksum(HERE/n) for n in ("PROFIT-FIRST.md", "profit-selection.json.gz",
                             "profit-retrospective.json.gz", *(tape_name(f) for f in tapes))})
    lock(HERE / "profit-lock.json", selected)
    print(json.dumps(selected), flush=True)


def locked():
    cfg = read_json(HERE / "profit-lock.json")
    for name, digest in cfg["sources"].items():
        if checksum(HERE / name) != digest:
            raise ValueError(f"Changed nominee source {name}")
    return cfg


def bootstrap(delta, seed=290):
    n = len(delta)
    rng = np.random.default_rng(seed)
    starts = rng.integers(0,n,size=(2000,(n+6)//7,1))
    slots = ((starts + np.arange(7)) % n).reshape(2000,-1)[:,:n]
    samples = np.asarray(delta)[slots].mean(axis=1)
    return np.quantile(samples, [.025,.5,.975]).tolist()


def comparison(fold):
    cfg = locked()
    tape = offers(fold)
    days = prepared(tape)
    groups = {k:cfg[k] for k in ("economic","cadence","static")}
    groups.update({f"alone/{name}":[name] for name in sorted(configurations())})
    for name in cfg["economic"]:
        reduced = [n for n in cfg["economic"] if n != name]
        if reduced:
            groups[f"omit/{name}"] = reduced
    books = {}
    for name, families in groups.items():
        rows = admission(tape["rows"], families)
        arms = {f"{lag}m/{cost}bps":metrics(rows,days,lag,cost,details=True) for lag in (0,5,15) for cost in (8,15)}
        books[name] = dict(families=families, ids=[r["id"] for r in rows], arms=arms)
    economic, static = (books[k]["arms"]["15m/15bps"] for k in ("economic","static"))
    delta = [economic["daily_exit_r"][d] - static["daily_exit_r"][d] for d in days]
    receipt = dict(fold=fold, sources={n:checksum(HERE/n) for n in ("profit-lock.json",tape_name(fold))},
                   provider_delivered=None, books=books, paired_r_per_day=float(np.mean(delta)),
                   seven_day_paired_95=bootstrap(delta))
    write_gz(HERE / f"profit-{fold}-comparison.json.gz",receipt)
    print(fold, json.dumps({k:economic[k] for k in ("admissions","completed","win_rate","profit_factor","expectancy_r","monthly_r","closed_per_day","longest_loss_streak")}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage",choices=("tape","select","compare"))
    parser.add_argument("--fold",choices=BLOCKS)
    parser.add_argument("--store",type=Path)
    args = parser.parse_args()
    if args.stage == "select":
        selection()
    elif args.stage == "compare" and args.fold:
        comparison(args.fold)
    elif args.stage == "tape" and args.fold and args.store:
        if args.fold in LATER:
            locked()
        tape = proposal_tape(args.store.resolve(), args.fold)
        write_gz(HERE / tape_name(args.fold), tape)
        print(args.fold, len(tape["rows"]), "unique proposals", flush=True)
    else:
        parser.error("Supply --fold for compare, and both --fold and --store for tape")
