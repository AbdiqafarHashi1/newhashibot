"""Bounded AUD replication using cached dealer prices and one seven-series vintage per week."""
import argparse
import csv
import json
from urllib.parse import urlencode

import pandas as pd

from currency_momentum import CURRENCIES, RULES, friday_for, price, scored_days, week_interval
from payoff_portfolio import measure
from petroleum_sources import PERIODS
from quotes import CACHE, atomic_json, checksum, claim_usage, month_bounds, prepare
from session_study import read_gz
from standalone_sources import REPORT, ROOT, retrieve


PHASE = "aud_transfer"
PERIODS[PHASE] = (("2026-07", "2026-08"), "2026-07-10", "2026-09-01")


def decode_bundle(content, date, earliest):
    reader = csv.reader(content.splitlines())
    pairs = [(ccy, spec[1]) for ccy, spec in CURRENCIES.items()]
    expected = ["observation_date"] + [symbol + "_" + date.replace("-", "") for _, symbol in pairs]
    if next(reader, []) != expected:
        raise ValueError("Each currency must have the exact pre-week vintage")
    result, seen = {ccy: [] for ccy, _ in pairs}, set()
    for row in reader:
        day = row[0]
        if len(row) != len(expected) or not earliest <= day <= date or day in seen:
            raise ValueError("Unbounded or duplicate H.10 date")
        seen.add(day)
        for (ccy, _), value in zip(pairs, row[1:], strict=True):
            if value not in ("", "."):
                result[ccy].append((day, value))
    return {ccy: sorted(values)[-40:] for ccy, values in result.items()}


def sources():
    path = REPORT / f"{PHASE}-momentum-inputs.json"
    saved = json.loads(path.read_text()) if path.exists() else {}
    dealers = {}
    for month in PERIODS[PHASE][0]:
        claim_usage(CACHE, "fx", *month_bounds(month), "development", "Mission-C")
        key = "AUDUSD-" + month
        cached = CACHE / "quotes" / (key + ".json")
        prior = saved.get("dealer", {}).get(key)
        if not prior and not cached.exists():
            raise ValueError("This feasibility check needs a restored dealer receipt")
        prior = prior or json.loads(cached.read_text())
        dealers[key] = prepare(("AUDUSD", month), {}, {("AUDUSD", month): prior})
    bundles, vintages = {}, {}
    dates = sorted({friday_for(day) for day in scored_days(PHASE)})
    for date in dates:
        start = (pd.Timestamp(date) - pd.Timedelta(days=58)).strftime("%Y-%m-%d")
        series = [spec[1] for spec in CURRENCIES.values()]
        query = {k: ",".join(v) for k, v in {"id": series, "cosd": [start] * len(series),
                 "coed": [date] * len(series), "vintage_date": [date] * len(series)}.items()}
        url = "https://alfred.stlouisfed.org/graph/alfredgraph.csv?" + urlencode(query)
        local = ROOT / "alfred" / ("H10-" + date + ".csv")
        record = retrieve(url, local, saved.get("bundles", {}).get(date))
        bundles[date] = record
        if "sha256" in record:
            unpacked = decode_bundle(local.read_text(), date, start)
            for ccy, values in unpacked.items():
                vintages[date + "-" + ccy] = {"observations": values}
    atomic_json(path, {"dealer": dealers, "bundles": bundles, "vintages": vintages})
    print(len(dates), "weekly vintages", sum(r.get("bytes", 0) for r in bundles.values()), "bytes")


def grade(persist=True):
    path = REPORT / f"{PHASE}-momentum-paths.json.gz"
    ledger = read_gz(path)
    dates = scored_days(PHASE)
    if ledger["dates"] != dates:
        raise ValueError("Wrong AUD transfer dates")
    arms = ledger["arms"]
    primary, control = [arms[rule + "_AUD"] for rule in RULES]
    result = {"source_sha256": checksum(path), "arms": {n: measure(rows, dates) for n, rows in arms.items()},
              "primary_minus_control": {k: week_interval([(dates, primary, control)], k) for k in ("5","5_stress","15_stress")}}
    if persist:
        atomic_json(REPORT / "aud-transfer-results.json", result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=("sources", "price", "grade"))
    args = parser.parse_args()
    if args.stage == "sources":
        sources()
    elif args.stage == "price":
        price(PHASE, {"AUD": CURRENCIES["AUD"]}, "PRODUCT-SCREEN.md")
    else:
        for name, r in grade()["arms"].items():
            s = r["scenarios"]
            print(name, s["5"]["completed"], s["5"]["profit_factor"], s["5_stress"]["net_r"], s["15_stress"]["net_r"])

