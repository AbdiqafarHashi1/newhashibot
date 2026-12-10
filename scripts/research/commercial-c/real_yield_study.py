"""As-published ten-year real yields and executable Gold catch-up trades."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
from decimal import Decimal
import json
from urllib.parse import urlencode

import numpy as np
import pandas as pd

from market import PERIODS as PANEL_PERIODS, Panel
from payoff_portfolio import measure, paired_interval, pool
from petroleum_sources import INITIAL_PHASES, PERIODS
from quotes import CACHE, HERE, OUT, atomic_json, checksum, claim_usage, month_bounds, prepare, records
from session_study import read_gz
from standalone_signals import at_local, event, prior_days
from standalone_sources import REPORT, ROOT, retrieve
from standalone_study import ordered_price
from study import compressed


RULE = "gold_real_yield"
CONTROL = "gold_yield_mirror_control"
SERIES = "DFII10"


def scored_days(phase):
    _, start, end = PERIODS[phase]
    return pd.bdate_range(start, pd.Timestamp(end) - pd.Timedelta(days=1)).strftime("%Y-%m-%d").tolist()


def vintage_for(day):
    return (pd.Timestamp(day) - pd.offsets.BDay()).strftime("%Y-%m-%d")


def read_vintage(content, date, earliest, series=SERIES, observations=6):
    reader = csv.reader(content.splitlines())
    expected = [series + "_" + date.replace("-", "")]
    if next(reader, []) != ["observation_date", *expected]:
        raise ValueError("ALFRED returned a different series or vintage")
    values = {}
    for row in reader:
        if len(row) != 2 or not earliest <= row[0] <= date or row[0] in values:
            raise ValueError("Unbounded or duplicate real-yield observation")
        if row[1] in ("", "."):
            continue
        value = Decimal(row[1])
        if not value.is_finite():
            raise ValueError("Invalid real yield")
        values[row[0]] = str(value)
    return sorted(values.items())[-observations:]


def inputs(phase):
    months, _, _ = PERIODS[phase]
    path = REPORT / f"{phase}-yield-inputs.json"
    saved = json.loads(path.read_text()) if path.exists() else {}
    priors = {(r["symbol"], r["month"]): r for r in json.loads((OUT / "data-manifest.json").read_text())["inputs"]}
    priors.update({("XAUUSD", m): r for m, r in saved.get("dealer", {}).items()})
    pins = {u: r["sha256"] for r in records() if r["venue"] == "Exness Raw Spread" and r["hash_unit"] == "archive"
            for u in r["urls"]}
    dealer = {}
    for month in months:
        claim_usage(CACHE, "gold", *month_bounds(month), "development", "Mission-C")
        dealer[month] = prepare(("XAUUSD", month), pins, priors)
    def load(date):
        earliest = (pd.Timestamp(date) - pd.Timedelta(days=20)).strftime("%Y-%m-%d")
        url = "https://alfred.stlouisfed.org/graph/alfredgraph.csv?" + urlencode(
            {"id": SERIES, "cosd": earliest, "coed": date, "vintage_date": date})
        local = ROOT / "alfred" / (SERIES + "-" + date + ".csv")
        record = retrieve(url, local, saved.get("vintages", {}).get(date))
        if "sha256" in record:
            record = {**record, "observations": read_vintage(local.read_text(), date, earliest)}
        return date, record
    dates = [vintage_for(d) for d in scored_days(phase)]
    with ThreadPoolExecutor(max_workers=2) as workers:
        vintages = dict(workers.map(load, dates))
    atomic_json(path, {"dealer": dealer, "vintages": vintages})
    print(phase, len(vintages), "vintages", flush=True)


def yield_shock(vintage, day):
    rows = vintage.get("observations", [])
    if len(rows) != 6:
        return None, "missing_vintage_observations"
    first, last = rows[0][0], rows[-1][0]
    if not last <= vintage_for(day) or not 0 < (pd.Timestamp(day) - pd.Timestamp(last)).days <= 5:
        return None, "stale_or_future_observation"
    if (pd.Timestamp(last) - pd.Timestamp(first)).days > 12:
        return None, "observation_gap"
    change = Decimal(rows[-1][1]) - Decimal(rows[0][1])
    facts = {"oldest_observation": first, "latest_observation": last, "yield_change_pp": float(change)}
    return facts, "eligible" if abs(change) >= Decimal(".10") else "below_threshold"


def price(phase):
    months, start, end = PERIODS[phase]
    PANEL_PERIODS[phase] = (list(months), start, end)
    source = REPORT / f"{phase}-yield-inputs.json"
    manifest = json.loads(source.read_text())
    dealer = {"XAUUSD-" + k: v for k, v in manifest["dealer"].items()}
    for name, record in dealer.items():
        if json.loads((CACHE / "quotes" / (name + ".json")).read_text()) != record:
            raise ValueError("Gold input identity changed")
    panel = Panel(phase, symbols=["XAUUSD"])
    bars = panel.bars("XAUUSD", 5)
    hist = prior_days(panel.quotes["XAUUSD"])
    mid = (bars.close + bars.ask_close) / 2
    arms = {RULE: [], CONTROL: []}
    observations, seen = [], set()
    for day in panel.daily:
        at = at_local(day, "08:30", "Europe/London")
        vdate = vintage_for(day)
        facts, state = yield_shock(manifest["vintages"][vdate], day)
        audit = {"day": day, "vintage": vdate, **(facts or {})}
        if state == "eligible":
            first, latest = facts["oldest_observation"], facts["latest_observation"]
            old, last = [mid.get(at_local(d, "16:00", "America/New_York"), np.nan) for d in (first, latest)]
            risk_range = hist.at[day, "median7"] if day in hist.index else np.nan
            side = -1 if facts["yield_change_pp"] > 0 else 1
            if latest in seen:
                state = "previously_issued_observation"
            elif not np.isfinite([old, last, risk_range, mid.at[at-5], mid.at[at]]).all() or risk_range <= 0:
                state = "missing_dealer_context"
            elif side * (last - old) > 0:
                state = "gold_already_adjusted"
            else:
                state = "confirmed"
                audit.update(prior_median_range=risk_range, first_gold_mid=old, last_gold_mid=last)
                seen.add(latest)
                for name, direction in ((RULE, side), (CONTROL, -side)):
                    arms[name].append(event(name, "XAUUSD", day, at - 5, at, direction, bars.loc[at],
                                            0.45 * risk_range, 2., 480, "London", dict(audit)))
        observations.append({**audit, "state": state})
    counts = ordered_price(panel, [e for rows in arms.values() for e in rows], dealer)
    files = (source, REPORT / "MACRO-TRANSFER.md")
    code = ("real_yield_study.py", "petroleum_sources.py", "standalone_signals.py", "standalone_study.py",
            "market.py", "quotes.py", "paper.py", "ticks.py")
    receipt = {"phase": phase, "dates": panel.daily, "observations": observations,
               "funnels": dict(Counter(r["state"] for r in observations)), "arms": arms,
               "source_hashes": {str(f): checksum(f) for f in files}, "code": {n: checksum(HERE / n) for n in code},
               "ordered_updates_in_requested_paths": counts}
    compressed(REPORT / f"{phase}-yield-paths.json.gz", receipt)
    print(phase, receipt["funnels"], counts, flush=True)


def grade(persist=True):
    blocks, paths, data, contrasts = {}, {}, {RULE: [], CONTROL: []}, []
    for phase in INITIAL_PHASES:
        path = REPORT / f"{phase}-yield-paths.json.gz"
        ledger = read_gz(path)
        dates = scored_days(phase)
        if dates != ledger["dates"]:
            raise ValueError("Incomplete Gold calendar")
        paths[str(path)] = checksum(path)
        arms = ledger["arms"]
        blocks[phase] = {}
        for name in (RULE, CONTROL):
            rows = arms[name]
            blocks[phase][name] = measure(rows, dates)
            data[name].append((dates, rows))
        contrasts.append((dates, arms[RULE], arms[CONTROL]))
    results = {"source_hashes": paths, "blocks": blocks, "pooled": {n: pool(v) for n, v in data.items()},
               "primary_minus_control_per_weekday": {k: paired_interval(contrasts, k) for k in ("5", "5_stress", "15_stress")}}
    if persist:
        atomic_json(REPORT / "yield-results.json", results)
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=("inputs", "price", "grade"))
    parser.add_argument("--phase", choices=INITIAL_PHASES)
    args = parser.parse_args()
    if args.stage == "grade":
        for name, result in grade()["pooled"].items():
            s = result["scenarios"]
            print(name, s["5"]["wins"], s["5"]["completed"], s["5"]["profit_factor"],
                  s["5_stress"]["net_r"], s["15_stress"]["net_r"])
    else:
        if not args.phase:
            parser.error("inputs and price require --phase")
        (inputs if args.stage == "inputs" else price)(args.phase)

