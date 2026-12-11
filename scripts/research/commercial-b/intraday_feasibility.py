"""Two independent, short-horizon mechanisms on held historical market inputs."""
import argparse
from collections import Counter
from pathlib import Path

import numpy as np
import pandas as pd

from acquire import HERE, checksum
from panel import DAY, FIVE, HOUR, load_panel, stamp
from profit_first import book, realized_risk
from run import write_gz
from strategies import Offer
from subscriber import local_day, result_stats, trade


DATES = {"pilot": ("2025-06-02", "2025-06-16"), "followup": ("2025-07-01", "2025-09-01")}
RULES = ("value_rotation", "directional_change")
HORIZON = 8


def value_area(native):
    if native.shape != (288, 4) or not np.isfinite(native).all():
        return None
    half = native.reshape(48, 6, 4)
    lows, highs = half[:, :, 2].min(axis=1), half[:, :, 1].max(axis=1)
    if highs.max() <= lows.min():
        return None
    edges = np.linspace(lows.min(), highs.max(), 33)
    # Include the bin containing each extreme, with the final right edge closed.
    floor = np.clip(np.searchsorted(edges, lows, side="right")-1, 0, 31)
    ceiling = np.clip(np.searchsorted(edges, highs, side="right")-1, 0, 31)
    bins = np.arange(32)
    visits = ((floor[:, None] <= bins) & (bins <= ceiling[:, None])).sum(axis=0)
    left = right = min(np.flatnonzero(visits == visits.max()), key=lambda i:(abs(i-15.5), i))
    covered = visits[left]
    while covered < .70 * visits.sum():
        if right == 31 or (left > 0 and visits[left-1] >= visits[right+1]):
            left -= 1
            covered += visits[left]
        else:
            right += 1
            covered += visits[right]
    return edges[left], edges[right+1]


def rotation(day, rows, area):
    if area is None or not np.isfinite(rows[0]).all():
        return
    lower, upper = area
    opened = rows[0, 0]
    side = 1 if opened < lower else -1 if opened > upper else 0
    if not side:
        return
    previous = None
    for i in range(0, len(rows)-5, 6):
        bar = rows[i:i+6]
        entry = bar[-1, 3]
        if not np.isfinite(bar).all() or not lower <= entry <= upper:
            previous = None
            continue
        if previous is not None:
            extreme = min(previous[:, 2].min(), bar[:, 2].min(), lower) if side == 1 else max(previous[:, 1].max(), bar[:, 1].max(), upper)
            risk = max(side*(entry-extreme), .0075*entry)
            target = upper if side == 1 else lower
            if side*(target-entry) >= 1.5*risk:
                yield day+(i+6)*FIVE, side, entry, risk, target, day+i*FIVE
                return
        previous = bar


def directional(day, rows, threshold):
    if not np.isfinite(threshold) or threshold <= 0:
        return
    direction, low, high = 0, None, None
    low_at = high_at = day
    for i, row in enumerate(rows):
        at = day+(i+1)*FIVE
        if not np.isfinite(row).all():
            direction, low, high = 0, None, None
            continue
        entry = row[3]
        if low is None:
            low = high = row[0]
            low_at = high_at = at-FIVE
        if entry < low:
            low, low_at = entry, at
        if entry > high:
            high, high_at = entry, at
        if direction <= 0 and entry >= low*(1+threshold):
            direction, risk, origin = 1, entry-low, low_at
        elif direction >= 0 and entry <= high*(1-threshold):
            direction, risk, origin = -1, high-entry, high_at
        else:
            continue
        yield at, direction, entry, risk, entry+direction*2*risk, origin
        low = high = entry
        low_at = high_at = at


def events(tape, names, start, end):
    result = {name: [] for name in names}
    for symbol in tape.symbols:
        native = tape.native[symbol]
        for day in range(start//DAY*DAY, end, DAY):
            offset = (day-tape.start)//FIVE
            if offset < 289 or offset >= len(native):
                continue
            # Roster and turnover are known at session opening and rechecked on confirmation.
            if day not in tape.turnover_rank.index or pd.isna(tape.turnover_rank.at[day,symbol]):
                continue
            prev, current = native[offset-288:offset], native[offset:offset+288]
            generators = {}
            if "value_rotation" in names:
                generators["value_rotation"] = rotation(day, current, value_area(prev))
            if "directional_change" in names:
                preceding = np.r_[native[offset-289, 3], prev[11:-1:12, 3]]
                hours = prev.reshape(24, 12, 4)
                tr = np.maximum(hours[:, :, 1].max(axis=1), preceding)-np.minimum(hours[:, :, 2].min(axis=1), preceding)
                threshold = max(.0075, tr.mean()/prev[-1, 3]) if np.isfinite(tr).all() and np.isfinite(prev).all() else np.nan
                generators["directional_change"] = directional(day, current, threshold)
            for name, stream in generators.items():
                for at, side, entry, risk, target, origin in stream:
                    if not start <= at < end or risk <= 0 or min(entry-side*risk, target) <= 0:
                        continue
                    clock = at//HOUR*HOUR
                    rank = tape.turnover_rank.at[clock, symbol]
                    if pd.isna(rank):
                        continue
                    offer = Offer(at, symbol, side, float(entry), float(risk), -float(rank), name, "all", origin)
                    result[name].append((offer, float(target)))
    return result


def score(tape, stream, dates, end):
    busy, batch = {}, {}
    reasons, rows = Counter(), []
    for offer, target in sorted(stream, key=lambda row:(row[0].at,-row[0].priority,row[0].symbol)):
        hour, symbol = offer.at//HOUR, offer.symbol
        if busy.get(symbol, 0) > offer.at:
            reasons["active_symbol"] += 1
            continue
        if batch.get(offer.side) == hour:
            reasons["same_direction_in_hour"] += 1
            continue
        batch[offer.side] = hour
        cfg = dict(width=1., target=offer.side*(target-offer.entry)/offer.atr, hours=HORIZON)
        arrivals = {str(d):trade(tape, offer, cfg, d, end+HORIZON*HOUR) for d in (0,5,15)}
        busy[symbol] = arrivals["0"]["until"]
        rows.append(dict(at=offer.at, watch_at=offer.watch_at, symbol=symbol, side=offer.side, entry=offer.entry,
                         entry_min=offer.entry-.35*offer.atr, entry_max=offer.entry+.35*offer.atr,
                         stop=offer.entry-offer.side*offer.atr, target=target, deadline=offer.at+HORIZON*HOUR,
                         arrivals=arrivals))
    arms = {}
    for lag in (0, 5, 15):
        for cost in (8, 15):
            monthly = {day[:7]:0. for day in dates}
            daily = dict.fromkeys(dates, 0)
            active, values = [], []
            for row in rows:
                fill = row["arrivals"][str(lag)]
                if "gross_r" not in fill:
                    continue
                net = fill["gross_r"]-fill["funding_r"]-cost/10000*fill["side_notional_r"]
                values.append((fill["until"], net))
                month = local_day(fill["until"])[:7]
                monthly[month] = monthly.get(month, 0.)+net
                daily[local_day(row["at"])] += 1
                active.append((fill["until"]-fill["filled_at"])/HOUR)
            ordered = [v for _, v in sorted(values, key=lambda item:item[0])]
            arms[f"{lag}m/{cost}bps"] = dict(**result_stats(ordered), **realized_risk(ordered), monthly_r=monthly,
                     closed_per_day=len(ordered)/len(dates), daily_closed_by_admission=daily,
                     median_hours=float(np.median(active)) if active else None,
                     p90_hours=float(np.quantile(active,.9)) if active else None,
                     statuses=dict(Counter(r["arrivals"][str(lag)]["status"] for r in rows)))
    return dict(raw_confirmations=len(stream), rejections=dict(reasons), entries=rows, arms=arms)


def run(store, stage):
    names = RULES if stage == "pilot" else book("intraday-pilot.json.gz")["advance"]
    if not names:
        raise ValueError("No intraday rule earned follow-up")
    first, last = DATES[stage]
    start, end = stamp(first)-3*HOUR, stamp(last)-3*HOUR
    dates = pd.date_range(first, last, freq="D", inclusive="left").strftime("%Y-%m-%d").tolist()
    through = (pd.Timestamp(last)+pd.offsets.MonthBegin()).date().isoformat()
    tape = load_panel(store, through)
    streams = events(tape, names, start, end)
    results = {name:score(tape, stream, dates, end) for name,stream in streams.items()}
    stress = {name:r["arms"]["15m/15bps"] for name,r in results.items()}
    advance = [name for name,r in stress.items() if (r["profit_factor"] or 0)>=1.5 and r["expectancy_r"]>0 and r["closed_per_day"]>=.5]
    sources = {name:checksum(HERE/name) for name in ("inputs.json","INTRADAY-FEASIBILITY.md")}
    sources["intraday_feasibility.py"] = checksum(Path(__file__))
    write_gz(HERE/f"intraday-{stage}.json.gz",dict(rules=results, advance=advance, sources=sources, days=dates,
             transport_delivered=None))
    for name,r in stress.items():
        print(name,len(results[name]["entries"]),{k:r[k] for k in ("completed","wins","closed_per_day","profit_factor","expectancy_r","median_hours","longest_loss_streak")})


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=DATES)
    parser.add_argument("--store", type=Path, required=True)
    args=parser.parse_args()
    run(args.store.resolve(), args.stage)
