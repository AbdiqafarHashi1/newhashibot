"""Dated first-release US petroleum stock tables and bounded dealer archives."""
import argparse
import csv
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from html.parser import HTMLParser
import json

import re
from urllib.request import urlopen

import pandas as pd

from quotes import CACHE, OUT, atomic_json, checksum, claim_usage, month_bounds, prepare, records
from standalone_sources import BLOCKS, REPORT, ROOT, retrieve


PERIODS = {name: (tuple(months), start, end) for name, (months, start, end, _) in BLOCKS.items()}
PERIODS.update({
    "spring": (("2026-03", "2026-04"), "2026-03-11", "2026-05-01"),
    "early_summer": (("2026-05", "2026-06"), "2026-05-12", "2026-07-01"),
})
INITIAL_PHASES = tuple(PERIODS)
OIL_YEARS = ("oil_2023", "oil_2024")
for year, first in ((2023, "01-11"), (2024, "01-10")):
    PERIODS[f"oil_{year}"] = (tuple(f"{year}-{month:02d}" for month in range(1, 13)),
                             f"{year}-{first}", f"{year+1}-01-01")
ARCHIVE = "https://www.eia.gov/petroleum/supply/weekly/archive/"
DIRECTORY = ROOT / "eia"


class EditionLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.dates = set()

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            match = re.fullmatch(r"/petroleum/supply/weekly/archive/(\d{4})/(\d{4}_\d\d_\d\d)/wpsr_\2\.php",
                                 dict(attrs).get("href", ""))
            if match and match.group(1) == match.group(2)[:4]:
                self.dates.add(match.group(2).replace("_", "-"))


def edition_dates(start, end):
    index = EditionLinks()
    with urlopen(ARCHIVE, timeout=35) as response:
        index.feed(response.read().decode())
    dates = sorted(d for d in index.dates if start <= d < end)
    if not dates:
        raise ValueError("EIA archive returned no listed dates for this period")
    return dates


def numeric_table(content, release):
    rows = list(csv.reader(content.splitlines()))
    header = rows[0]
    if header[:1] != ["STUB_1"] or header[3] != "Difference":
        raise ValueError("Unexpected EIA stock-table headers")
    week, previous = (pd.to_datetime(value, format="%m/%d/%Y" if len(value.split("/")[-1]) == 4 else "%m/%d/%y")
                      for value in header[1:3])
    if (week - previous).days != 7 or not 1 <= (pd.Timestamp(release) - week).days <= 10:
        raise ValueError("Inventory week inconsistent with dated release")
    matches = [row for row in rows if row and row[0].strip() == "Commercial (Excluding SPR)"]
    if len(matches) != 1:
        raise ValueError("Commercial stock row ambiguous")
    now, then, change = (Decimal(number.replace(",", "")) for number in matches[0][1:4])
    if min(now, then) <= 0 or abs(now - then - change) > Decimal(".003"):
        raise ValueError("Published inventory arithmetic does not reconcile")
    return {"week_ending": week.strftime("%Y-%m-%d"), "stocks_million_bbl": float(now),
            "previous_million_bbl": float(then), "change_million_bbl": float(change)}


def petroleum_inputs(phase):
    _, start, end = PERIODS[phase]
    path = REPORT / f"{phase}-petroleum-inputs.json"
    prior = json.loads(path.read_text()) if path.exists() else {}
    # The edition list is frozen on first acquisition. Restoration uses only the pinned dated URLs.
    dates = sorted(prior) if prior else edition_dates((pd.Timestamp(start) - pd.Timedelta(weeks=8)).strftime("%Y-%m-%d"), end)
    def load(day):
        stamp = day.replace("-", "_")
        url = f"{ARCHIVE}{day[:4]}/{stamp}/csv/table1.csv"
        local = DIRECTORY / f"table1-{day}.csv"
        row = retrieve(url, local, prior.get(day))
        if "sha256" in row:
            raw = local.read_bytes()
            try:
                content = raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                content = raw.decode("cp1252")
            try:
                values = numeric_table(content, day)
            except ValueError as exc:
                return day, {**row, "data_issue": str(exc)}
            row = {**row, **values}
        return day, row
    with ThreadPoolExecutor(max_workers=4) as executor:
        result = dict(executor.map(load, dates))
    atomic_json(path, result)
    return result


def dealer_inputs(phase):
    months, _, _ = PERIODS[phase]
    path = REPORT / f"{phase}-followup-dealer.json"
    prior = {(r["symbol"], r["month"]): r for r in json.loads((OUT / "data-manifest.json").read_text())["inputs"]}
    if path.exists():
        prior.update({(r["symbol"], r["month"]): r for r in json.loads(path.read_text()).values()})
    for month in months:
        claim_usage(CACHE, "fx", *month_bounds(month), "development", "Mission-C")
    symbols = ("USDCAD", "GBPUSD") if phase in ("spring", "early_summer") else ("USDCAD",)
    pins = {u: r["sha256"] for r in records() if r["venue"] == "Exness Raw Spread" and r["hash_unit"] == "archive"
            for u in r["urls"]}
    result = {symbol + "-" + month: prepare((symbol, month), pins, prior) for month in months for symbol in symbols}
    atomic_json(path, result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=PERIODS)
    parser.add_argument("source", choices=("dealer", "petroleum"))
    args = parser.parse_args()
    result = (petroleum_inputs if args.source == "petroleum" else dealer_inputs)(args.phase)
    print(args.phase, args.source, len(result), flush=True)

