"""Standalone post-inventory USDCAD and unchanged GBPUSD NR7 transfer."""
import argparse
from collections import Counter
import json
from statistics import median

import numpy as np
import pandas as pd

from market import PERIODS as PANEL_PERIODS, Panel
from payoff_portfolio import measure, paired_interval, pool
from petroleum_sources import INITIAL_PHASES, OIL_YEARS, PERIODS
from quotes import CACHE, HERE, atomic_json, checksum
from session_study import read_gz
from standalone_signals import at_local, event, prior_days, range_signals
from standalone_sources import REPORT
from standalone_study import ordered_price
from study import compressed


PAIRS = {"petroleum": ("inventory_news", "inventory_mirror_control"), "sterling": ("fx_nr7", "fx_wr7_control")}
TRANSFER = ("spring", "early_summer")


def oil_news(editions, day, watch):
    if day not in editions:
        return None, "no_release"
    if pd.Timestamp(day).weekday() != 2:
        return None, "off_schedule_weekday"
    dates = sorted(date for date in editions if date <= day)[-7:]
    if len(dates) != 7:
        return None, "incomplete_editions"
    rows = [editions[d] for d in dates]
    if any(row.get("data_issue") for row in rows):
        return None, "invalid_published_table"
    if not all(row.get("modified_ms") and row["modified_ms"] <= watch * 60_000
               and "change_million_bbl" in row for row in rows):
        return None, "missing_or_late_vintage"
    weeks = [pd.Timestamp(row["week_ending"]) for row in rows]
    if any((b - a).days != 7 for a, b in zip(weeks, weeks[1:])):
        return None, "incomplete_inventory_weeks"
    changes = [row["change_million_bbl"] for row in rows]
    reference = median(changes[:-1])
    surprise = changes[-1] - reference
    facts = {"editions": dates, "week_ending": rows[-1]["week_ending"], "change_million_bbl": changes[-1],
             "median_previous_six": reference, "surprise_million_bbl": surprise}
    return facts, "eligible" if abs(surprise) >= 1 else "below_threshold"


def oil_signals(panel, history, editions):
    bars = panel.bars("USDCAD", 5)
    arms = {name: [] for name in PAIRS["petroleum"]}
    observations, reasons = [], Counter()
    for day in panel.daily:
        watch = at_local(day, "11:00", "America/New_York")
        at = watch + 5
        facts, state = oil_news(editions, day, watch)
        audit = {"date": day, "watch": watch, **(facts or {})}
        if state == "eligible":
            prev, curr = bars.loc[watch], bars.loc[at]
            risk_range = history.at[day, "median7"] if day in history.index else np.nan
            prices = (prev.close, prev.ask_close, curr.close, curr.ask_close, risk_range)
            if not np.isfinite(prices).all() or risk_range <= 0:
                state = "missing_dealer_context"
            else:
                mid, now = (prev.close + prev.ask_close) / 2, (curr.close + curr.ask_close) / 2
                side = 1 if facts["surprise_million_bbl"] > 0 else -1
                audit.update(watch_mid=mid, confirmation_mid=now, prior_median_range=risk_range)
                if side * (now - mid) <= 0:
                    state = "failed_confirmation"
                else:
                    state = "confirmed"
                    for name, direction in zip(PAIRS["petroleum"], (side, -side), strict=True):
                        arms[name].append(event(name, "USDCAD", day, watch, at, direction, curr, 0.4 * risk_range,
                                                2., 240, "New York", dict(audit)))
        reasons[state] += 1
        if state != "no_release":
            observations.append({**audit, "state": state})
    return arms, dict(reasons), observations


def price(phase, method):
    if method == "sterling" and phase not in TRANSFER:
        raise ValueError("Original GBPUSD paths already exist")
    months, start, end = PERIODS[phase]
    PANEL_PERIODS[phase] = (list(months), start, end)
    symbol = "GBPUSD" if method == "sterling" else "USDCAD"
    dealer = REPORT / f"{phase}-followup-dealer.json"
    manifest = json.loads(dealer.read_text())
    for month in months:
        name = symbol + "-" + month
        local = json.loads((CACHE / "quotes" / (name + ".json")).read_text())
        if local != manifest[name]:
            raise ValueError("Dealer input identity changed")
    panel = Panel(phase, symbols=[symbol])
    history = prior_days(panel.quotes[symbol])
    files = [dealer, REPORT / "FOLLOWUP.md"]
    if phase in OIL_YEARS:
        files.append(REPORT / "MACRO-TRANSFER.md")
    if method == "sterling":
        arms, reasons = range_signals(panel, symbol, history)
        observations = []
    else:
        source = REPORT / f"{phase}-petroleum-inputs.json"
        files.append(source)
        arms, reasons, observations = oil_signals(panel, history, json.loads(source.read_text()))
    events = [e for rows in arms.values() for e in rows]
    counts = ordered_price(panel, events, manifest)
    code = ("market.py", "paper.py", "ticks.py", "quotes.py", "standalone_signals.py", "standalone_study.py",
            "petroleum_sources.py", "petroleum_study.py")
    receipt = {"phase": phase, "method": method, "dates": panel.daily, "source_hashes": {str(f): checksum(f) for f in files},
               "code": {n: checksum(HERE / n) for n in code}, "ordered_updates_in_requested_paths": counts,
               "funnels": reasons, "dated_releases": observations, "arms": arms}
    compressed(REPORT / f"{phase}-{method}-paths.json.gz", receipt)
    print(phase, method, reasons, counts, flush=True)


def grade(persist=True, oil_transfer=False):
    results = {}
    for method, (primary, control) in PAIRS.items():
        if oil_transfer and method != "petroleum":
            continue
        phases = OIL_YEARS if oil_transfer else TRANSFER if method == "sterling" else INITIAL_PHASES
        if oil_transfer:
            primary, control = control, primary
        arms = {primary: [], control: []}
        by_phase, hashes = {}, {}
        for phase in phases:
            path = REPORT / f"{phase}-{method}-paths.json.gz"
            ledger = read_gz(path)
            hashes[str(path)] = checksum(path)
            _, start, end = PERIODS[phase]
            dates = pd.bdate_range(start, pd.Timestamp(end) - pd.Timedelta(days=1)).strftime("%Y-%m-%d").tolist()
            if dates != ledger["dates"] or ledger["method"] != method or ledger["phase"] != phase:
                raise ValueError("Wrong dates or rule in path ledger")
            by_phase[phase] = {}
            for name in arms:
                rows = ledger["arms"][name]
                if len({e["day"] for e in rows}) != len(rows):
                    raise ValueError("Unexpected overlapping daily opportunities")
                arms[name].append((dates, rows))
                by_phase[phase][name] = measure(rows, dates)
        pooled = {n: pool(blocks) for n, blocks in arms.items()}
        aligned = [(d, x, y) for (d, x), (_, y) in zip(arms[primary], arms[control], strict=True)]
        results[method] = {"source_hashes": hashes, "blocks": by_phase, "pooled": pooled,
                           "primary_minus_control_per_weekday": {k: paired_interval(aligned, k)
                                                                 for k in ("5", "5_stress", "15_stress")},
                           "positive_stress_each_block": all(by_phase[p][primary]["scenarios"][k]["net_r"] > 0
                                                            for p in phases for k in ("5_stress", "15_stress"))}
    if persist:
        filename = "oil-transfer-results.json" if oil_transfer else "followup-results.json"
        atomic_json(REPORT / filename, results)
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=("price", "grade", "grade-oil-transfer"))
    parser.add_argument("--phase", choices=PERIODS)
    parser.add_argument("--method", choices=PAIRS)
    args = parser.parse_args()
    if args.stage == "price":
        if not args.phase or not args.method:
            parser.error("price requires both phase and method")
        price(args.phase, args.method)
    else:
        for method, r in grade(oil_transfer=args.stage == "grade-oil-transfer").items():
            for name, result in r["pooled"].items():
                scenarios = result["scenarios"]
                print(name, scenarios["5"]["wins"], scenarios["5"]["completed"], scenarios["5"]["profit_factor"],
                      scenarios["5_stress"]["net_r"], scenarios["15_stress"]["net_r"])

