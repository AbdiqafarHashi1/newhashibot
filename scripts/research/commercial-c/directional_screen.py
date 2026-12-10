"""Count event-time setups on cached bars before pricing eligible quote paths."""
import argparse
from collections import Counter, deque
import json

import numpy as np
import pandas as pd

from market import PERIODS, Panel
from payoff_audit import pf_pass
from payoff_portfolio import measure
from portfolio import select_events
from quotes import CACHE, HERE, atomic_json, checksum, claim_usage, month_bounds
from session_study import read_gz
from standalone_signals import at_local, event, prior_days
from standalone_sources import REPORT
from standalone_study import ordered_price
from study import compressed


SYMBOLS = ("EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "XAUUSD")
BLOCKS = {"feasibility": (("2026-01",), "2026-01-12", "2026-01-24"),
          "validation": (("2026-05", "2026-06"), "2026-06-08", "2026-06-20")}
RULES = ("directional_continuation", "directional_mirror")


def changes(series, threshold):
    """A leg is known only at its reversal. Its overshoot starts at its confirmation."""
    direction = 0
    anchor = high = low = extreme = None
    completed = deque(maxlen=2)
    for at, mid in series.items():
        if not np.isfinite(mid):
            direction, anchor = 0, None
            completed.clear()
            continue
        if not direction:
            high = mid if anchor is None else max(high, mid)
            low = mid if anchor is None else min(low, mid)
            anchor = mid
            direction = 1 if mid >= low + threshold else -1 if mid <= high - threshold else 0
            extreme = mid
            continue
        extreme = max(extreme, mid) if direction == 1 else min(extreme, mid)
        if direction * (extreme - mid) < threshold:
            continue
        extension = direction * (extreme - anchor) / threshold
        completed.append((direction, extension))
        direction = -direction
        anchor = extreme = mid
        if len(completed) == 2 and completed[0][1] >= 1 and completed[1][1] < .5:
            yield int(at), direction, completed[0][1], completed[1][1]


def opportunities(panel, symbol):
    history, bars = prior_days(panel.quotes[symbol]), panel.bars(symbol, 5)
    mid = (bars.close + bars.ask_close)/2
    output, reasons = {rule+"_"+symbol: [] for rule in RULES}, Counter()
    for day in panel.daily:
        bounds = [at_local(day, hhmm, "Europe/London") for hhmm in ("04:00", "07:00", "15:30")]
        width = history.at[day, "median7"] if day in history.index else np.nan
        if not np.isfinite(width) or width <= 0:
            reasons["missing_prior_days"] += 1
            continue
        step = width * .12
        next_available = bounds[1]
        for at, side, strong, weak in changes(mid.loc[bounds[0]:bounds[2]], step):
            if at < bounds[1]:
                continue
            if at < next_available:
                reasons["locked"] += 1
                continue
            next_available = at + 120
            facts = {"prior_median_range": width, "threshold": step, "prior_impulse_units": strong,
                     "counter_leg_units": weak}
            for name, direction in zip(RULES, (side, -side), strict=True):
                rule = name + "_" + symbol
                output[rule].append(event(rule, symbol, day, at - 5, at, direction, bars.loc[at], 2*step,
                                          2., 120, "London", facts))
            reasons["confirmed"] += 1
    return output, dict(reasons)


def read_panel(block, symbols):
    months, start, end = BLOCKS[block]
    PERIODS["directional_"+block] = (list(months), start, end)
    manifest = {}
    # Every named dealer source is already in a preceding, versioned study.
    for path in REPORT.glob("*inputs.json"):
        data = json.loads(path.read_text())
        rows = data.get("dealer", data).values()
        for row in rows:
            if isinstance(row, dict) and "archive_sha256" in row:
                manifest[row["symbol"]+"-"+row["month"]] = row
    for sym in symbols:
        for month in months:
            key = sym+"-"+month
            claim_usage(CACHE, "gold" if sym == "XAUUSD" else "fx", *month_bounds(month), "development", "Mission-C")
            if json.loads((CACHE/"quotes"/(key+".json")).read_text()) != manifest[key]:
                raise ValueError("Missing or changed cached research input: " + key)
    return Panel("directional_"+block, symbols=symbols), {s+"-"+m: manifest[s+"-"+m] for s in symbols for m in months}


def validation_set():
    feasibility = json.loads((REPORT / "directional-feasibility-results.json").read_text())
    return tuple(s for s, passes in feasibility["validates"].items() if passes)


def count(block):
    symbols = SYMBOLS if block == "feasibility" else validation_set()
    panel, dealer = read_panel(block, symbols)
    arms, funnels = {}, {}
    for symbol in symbols:
        candidates, funnels[symbol] = opportunities(panel, symbol)
        arms.update(candidates)
    primary = [row for symbol in symbols for row in arms[RULES[0]+"_"+symbol]]
    grouped, _ = select_events(primary)
    cover = {s:len(arms[RULES[0]+"_"+s]) for s in symbols}
    priced = list(symbols) if block == "validation" or len(primary) >= 2*len(panel.daily) else [s for s in symbols if cover[s] >= 3]
    spreads = [(-e["score"]) for e in primary]
    result = {"block": block, "dates": panel.daily, "symbols": list(symbols), "priced_symbols": priced,
              "confirmations": len(primary), "grouped_upper_bound": len(grouped), "count_by_symbol": cover, "funnels": funnels,
              "median_spread_over_initial_risk": float(np.median(spreads)) if spreads else None, "dealer": dealer,
              "arms": arms, "protocol_sha256": checksum(REPORT/"PRODUCT-SCREEN.md")}
    atomic_json(REPORT / f"directional-{block}-counts.json", result)
    print(block, len(primary), "across", len(panel.daily), "weekdays", len(grouped), "grouped;", cover, "priced", priced)


def price(block):
    path = REPORT / f"directional-{block}-counts.json"
    audit = json.loads(path.read_text())
    wanted = audit["priced_symbols"]
    panel, dealer = read_panel(block, wanted)
    if dealer != {k:r for k,r in audit["dealer"].items() if r["symbol"] in wanted}:
        raise ValueError("Input changed after counting")
    arms = {n:rows for n,rows in audit["arms"].items() if n.rsplit("_",1)[-1] in wanted}
    events = [row for v in arms.values() for row in v]
    counts = ordered_price(panel, events, dealer)
    receipt = {"phase": block, "dates": panel.daily, "arms": arms, "ordered_updates_in_requested_paths": counts,
               "source_hashes": {str(path): checksum(path)}, "code": {n:checksum(HERE/n) for n in
                   ("directional_screen.py","standalone_signals.py","standalone_study.py","market.py","paper.py","ticks.py","quotes.py")}}
    compressed(REPORT/f"directional-{block}-paths.json.gz", receipt)


def grade(block, persist=True):
    path = REPORT/f"directional-{block}-paths.json.gz"
    ledger = read_gz(path)
    dates = ledger["dates"]
    arms = {rule: measure(rows, dates) for rule, rows in ledger["arms"].items()}
    primary = [e for rule, rows in ledger["arms"].items() if rule.startswith(RULES[0]) for e in rows]
    selected, _ = select_events(primary)
    valid = {}
    for rule, result in arms.items():
        if rule.startswith(RULES[0]):
            s = result["scenarios"]
            valid[rule.rsplit("_",1)[-1]] = (s["5"]["completed"] >= 4 and pf_pass(s["5"])
                                             and all(s[k]["net_r"] > 0 for k in ("5_stress","15_stress")))
    result = {"source_sha256": checksum(path), "arms": arms, "validates": valid, "grouped": measure(selected, dates)}
    if persist:
        atomic_json(REPORT/f"directional-{block}-results.json", result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=("count","price","grade"))
    parser.add_argument("block", choices=BLOCKS)
    args = parser.parse_args()
    if args.stage == "grade":
        result = grade(args.block)
        print(result["validates"])
        for name, row in result["arms"].items():
            s = row["scenarios"]
            print(name, s["5"]["completed"], s["5"]["profit_factor"], s["5_stress"]["net_r"], s["15_stress"]["net_r"])
    else:
        (count if args.stage == "count" else price)(args.block)

