"""Frozen weekly H.10 momentum observed through the actual historical ALFRED vintages."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
import json
from urllib.error import HTTPError
from urllib.parse import urlencode

import numpy as np
import pandas as pd

from market import PERIODS as PANEL_PERIODS, Panel
from payoff_portfolio import measure, pool
from petroleum_sources import INITIAL_PHASES, PERIODS
from quotes import CACHE, HERE, OUT, atomic_json, checksum, claim_usage, month_bounds, prepare, records
from real_yield_study import read_vintage, scored_days
from session_study import read_gz
from standalone_signals import at_local, event, prior_days
from standalone_sources import REPORT, ROOT, retrieve
from standalone_study import ordered_price
from study import compressed


# symbol orientation determines the native H.10 quotation and the executable side.
CURRENCIES = {
    "AUD": ("AUDUSD", "DEXUSAL", "09:15", "Asia/Tokyo"),
    "CAD": ("USDCAD", "DEXCAUS", "09:45", "America/New_York"),
    "CHF": ("USDCHF", "DEXSZUS", "08:15", "Europe/London"),
    "EUR": ("EURUSD", "DEXUSEU", "08:15", "Europe/London"),
    "GBP": ("GBPUSD", "DEXUSUK", "08:15", "Europe/London"),
    "JPY": ("USDJPY", "DEXJPUS", "09:15", "Asia/Tokyo"),
    "NZD": ("NZDUSD", "DEXUSNZ", "09:15", "Asia/Tokyo"),
}
RULES = ("momentum", "mirror_control")


def friday_for(day):
    stamp = pd.Timestamp(day)
    return (stamp - pd.Timedelta(days=stamp.weekday()+3)).strftime("%Y-%m-%d")


def sources(phase):
    months, _, _ = PERIODS[phase]
    path = REPORT / f"{phase}-momentum-inputs.json"
    saved = json.loads(path.read_text()) if path.exists() else {}
    prior = {(r["symbol"], r["month"]): r for r in json.loads((OUT / "data-manifest.json").read_text())["inputs"]}
    prior.update({(r["symbol"], r["month"]): r for r in saved.get("dealer", {}).values() if "archive_sha256" in r})
    pins = {u:r["sha256"] for r in records() if r["venue"] == "Exness Raw Spread" and r["hash_unit"] == "archive"
            for u in r["urls"]}
    for month in months:
        claim_usage(CACHE, "fx", *month_bounds(month), "development", "Mission-C")
    def dealer_job(job):
        symbol, month = job
        try:
            record = prepare(job, pins, prior)
        except HTTPError as exc:
            if exc.code != 404 or job in prior:
                raise
            record = {"url": exc.url, "symbol": symbol, "month": month, "http_status": 404}
        return symbol + "-" + month, record
    jobs = [(s, m) for s, _, _, _ in CURRENCIES.values() for m in months]
    with ThreadPoolExecutor(max_workers=3) as workers:
        dealers = dict(workers.map(dealer_job, jobs))
    def fx_job(job):
        date, ccy = job
        _, series, _, _ = CURRENCIES[ccy]
        earliest = (pd.Timestamp(date) - pd.Timedelta(days=58)).strftime("%Y-%m-%d")
        url = "https://alfred.stlouisfed.org/graph/alfredgraph.csv?" + urlencode(
            {"id": series, "cosd": earliest, "coed": date, "vintage_date": date})
        local = ROOT / "alfred" / f"{series}-{date}.csv"
        key = date + "-" + ccy
        record = retrieve(url, local, saved.get("vintages", {}).get(key))
        if "sha256" in record:
            record = {**record, "observations": read_vintage(local.read_text(), date, earliest, series, 40)}
        return key, record
    dates = sorted({friday_for(d) for d in scored_days(phase)})
    with ThreadPoolExecutor(max_workers=2) as workers:
        vintages = dict(workers.map(fx_job, [(d, c) for d in dates for c in CURRENCIES]))
    atomic_json(path, {"dealer": dealers, "vintages": vintages})
    print(phase, len(dealers), len(vintages), flush=True)


def ranked_week(vintages, day):
    date = friday_for(day)
    data = {c: dict(vintages.get(date + "-" + c, {}).get("observations", [])) for c in CURRENCIES}
    dates = sorted(set.intersection(*(set(series) for series in data.values())))[-21:]
    if len(dates) != 21 or dates[-1] > date:
        return {}, {"state": "incomplete_or_future_window", "vintage": date}
    first, last = dates[0], dates[-1]
    if (pd.Timestamp(day) - pd.Timestamp(last)).days > 12 or (pd.Timestamp(last) - pd.Timestamp(first)).days > 38:
        return {}, {"state": "stale_window", "vintage": date, "first": first, "last": last}
    returns = {}
    for c, observations in data.items():
        old, new = Decimal(observations[first]), Decimal(observations[last])
        if min(old, new) <= 0:
            raise ValueError("Invalid USD exchange rate")
        returns[c] = (new / old if CURRENCIES[c][0].startswith(c) else old / new) - 1
    eligible = {}
    for c, ret in returns.items():
        higher_or_equal = sum(other >= ret for other in returns.values())
        lower_or_equal = sum(other <= ret for other in returns.values())
        if ret > 0 and higher_or_equal <= 2:
            eligible[c] = 1
        elif ret < 0 and lower_or_equal <= 2:
            eligible[c] = -1
    return eligible, {"state": "ranked", "vintage": date, "first": first, "last": last,
                      "returns_usd_per_currency": {c: float(r) for c, r in returns.items()}, "eligible": eligible}


def price(phase, currencies=None, extra_protocol=None):
    currencies = CURRENCIES if currencies is None else currencies
    source = REPORT / f"{phase}-momentum-inputs.json"
    manifest = json.loads(source.read_text())
    dealer = manifest["dealer"]
    months, start, end = PERIODS[phase]
    PANEL_PERIODS[phase] = (list(months), start, end)
    available = []
    for symbol, _, _, _ in currencies.values():
        for month in months:
            key = symbol + "-" + month
            if "archive_sha256" not in dealer[key]:
                break
            if json.loads((CACHE / "quotes" / (key + ".json")).read_text()) != dealer[key]:
                raise ValueError("Dealer inputs no longer match")
        else:
            available.append(symbol)
    panel = Panel(phase, symbols=available)
    bars = {s: panel.bars(s, 5) for s in available}
    history = {s: prior_days(panel.quotes[s]) for s in available}
    arms = {rule + "_" + c: [] for c in currencies for rule in RULES}
    observations, funnels = [], {c: Counter() for c in currencies}
    for day in panel.daily:
        eligible, watch = ranked_week(manifest["vintages"], day)
        observations.append({"day": day, **watch})
        for c, (symbol, _, hhmm, zone) in currencies.items():
            if c not in eligible:
                funnels[c][watch["state"] if watch["state"] != "ranked" else "outside_rank"] += 1
                continue
            at = at_local(day, hhmm, zone)
            if symbol not in available:
                funnels[c]["unavailable_dealer_symbol"] += 1
                continue
            b = bars[symbol].loc[at]
            width = history[symbol].at[day, "median7"] if day in history[symbol].index else np.nan
            if not np.isfinite([b.close, b.ask_close, bars[symbol].at[at-5, "close"], width]).all() or width <= 0:
                funnels[c]["missing_dealer_context"] += 1
                continue
            side = eligible[c] if symbol.startswith(c) else -eligible[c]
            facts = {"vintage": watch["vintage"], "first": watch["first"], "last": watch["last"],
                     "return_usd_per_currency": watch["returns_usd_per_currency"][c], "prior_median_range": width}
            for rule, direction in zip(RULES, (side, -side), strict=True):
                name = rule + "_" + c
                arms[name].append(event(name, symbol, day, at-5, at, direction, b, width/2, 2., 360, zone, facts))
            funnels[c]["confirmed"] += 1
    counts = ordered_price(panel, [e for rows in arms.values() for e in rows], dealer)
    files = (source, REPORT / "CURRENCY-MOMENTUM.md")
    code = ("currency_momentum.py", "real_yield_study.py", "standalone_signals.py", "standalone_study.py",
            "market.py", "paper.py", "quotes.py", "ticks.py", "petroleum_sources.py")
    if extra_protocol:
        files += (REPORT / extra_protocol,)
        code += ("aud_transfer.py",)
    receipt = {"phase": phase, "dates": panel.daily, "observations": observations, "funnels": funnels, "arms": arms,
               "source_hashes": {str(f): checksum(f) for f in files}, "code": {n: checksum(HERE/n) for n in code},
               "ordered_updates_in_requested_paths": counts}
    compressed(REPORT / f"{phase}-momentum-paths.json.gz", receipt)
    print(phase, {c: v["confirmed"] for c, v in funnels.items()}, counts, flush=True)


def week_interval(blocks, field):
    # Jointly resample actual calendar weeks within each historical block. Retain partial and zero weeks.
    rng = np.random.default_rng(289)
    numerator = np.zeros(3000)
    denominator = np.zeros(3000)
    total = days = 0
    for dates, primary, control in blocks:
        groups = {}
        for day in dates:
            key = friday_for(day)
            groups.setdefault(key, [0., 0])[1] += 1
        for rows, side in ((primary, 1), (control, -1)):
            for event_ in rows:
                groups[friday_for(event_["day"])][0] += side * event_["outcomes"][field].get("net_r", 0.)
        values = np.asarray(list(groups.values()))
        total += values[:, 0].sum()
        days += len(dates)
        samples = rng.integers(0, len(values), size=(3000, len(values)))
        numerator += values[samples, 0].sum(axis=1)
        denominator += values[samples, 1].sum(axis=1)
    return {"difference_r_per_weekday": total / days, "paired_calendar_week_95": np.quantile(numerator/denominator, [.025, .975]).tolist()}


def grade(persist=True):
    hashes, blocks, history, contrasts = {}, {}, {}, {c: [] for c in CURRENCIES}
    for phase in INITIAL_PHASES:
        file = REPORT / f"{phase}-momentum-paths.json.gz"
        ledger = read_gz(file)
        dates = scored_days(phase)
        if dates != ledger["dates"]:
            raise ValueError("Momentum calendar changed")
        hashes[str(file)] = checksum(file)
        blocks[phase] = {}
        for c in CURRENCIES:
            rows = [ledger["arms"][rule+"_"+c] for rule in RULES]
            contrasts[c].append((dates, *rows))
            for rule, selected in zip(RULES, rows, strict=True):
                name = rule + "_" + c
                history.setdefault(name, []).append((dates, selected))
                blocks[phase][name] = measure(selected, dates)
    pooled = {n:pool(v) for n, v in history.items()}
    intervals = {c:{k:week_interval(data,k) for k in ("5","5_stress","15_stress")} for c,data in contrasts.items()}
    decisions = {}
    for c in CURRENCIES:
        name = "momentum_" + c
        pf = pooled[name]["scenarios"]["5"]["profit_factor"]
        stable = all(blocks[p][name]["scenarios"][k]["net_r"] > 0 for p in INITIAL_PHASES for k in ("5_stress","15_stress"))
        decisions[c] = {"positive_stress_each_block": stable, "advance": stable and pf is not None and pf >= 1.5}
    result = {"source_hashes": hashes, "blocks": blocks, "pooled": pooled, "week_paired": intervals, "decisions": decisions}
    if persist:
        atomic_json(REPORT / "momentum-results.json", result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=("sources","price","grade"))
    parser.add_argument("--phase", choices=INITIAL_PHASES)
    args = parser.parse_args()
    if args.stage == "grade":
        for name, row in grade()["pooled"].items():
            s = row["scenarios"]
            print(name, s["5"]["completed"], s["5"]["profit_factor"], s["5_stress"]["net_r"], s["15_stress"]["net_r"])
    else:
        if not args.phase:
            parser.error("sources and price require --phase")
        (sources if args.stage == "sources" else price)(args.phase)

