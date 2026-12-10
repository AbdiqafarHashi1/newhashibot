"""Causal monthly membership, previous-day turnover and complete closed-hour indicators."""
from dataclasses import dataclass
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pandas as pd

from acquire import HERE, MONTHS, START, END, checksum, read_json

FIVE = 300_000
HOUR = 12 * FIVE
DAY = 24 * HOUR
FIELDS = ("open", "high", "low", "close", "quote_volume", "taker_buy_quote_volume")


def stamp(s):
    return int(pd.Timestamp(s, tz="UTC").timestamp() * 1000)


@dataclass
class Tape:
    start: int
    symbols: list
    hours: dict
    observed: pd.DataFrame
    turnover_rank: pd.DataFrame
    native: dict
    funding: dict


def read_archive(cache, record):
    path = cache / "objects" / record["sha256"]
    if checksum(path) != record["sha256"]:
        raise ValueError(f"Input hash mismatch: {record['url']}")
    with ZipFile(path) as archive:
        if len(archive.namelist()) != 1 or Path(archive.namelist()[0]).name != record["url"].split("/")[-1][:-4] + ".csv":
            raise ValueError("Unexpected archive member")
        return pd.read_csv(archive.open(archive.namelist()[0]))


def load_panel(store, through, manifest=None):
    manifest = manifest if manifest is not None else read_json(HERE / "inputs.json")
    end = stamp(through)
    allowed = {(stamp(START),stamp(END)),(stamp(START),stamp("2025-09-01")),
               (stamp("2025-11-01"),stamp("2026-03-01")),(stamp("2026-02-01"),stamp("2026-09-01")),
               (stamp("2026-07-01"),stamp("2026-11-01"))}
    start = stamp(manifest["start"])
    if (start,stamp(manifest["end_exclusive"])) not in allowed or not start < end <= stamp(manifest["end_exclusive"]):
        raise ValueError("Outside Mission B declaration")
    symbols = sorted({r["symbol"] for p in manifest["rosters"].values() for r in p["constituents"] if r["symbol"]})
    clock = np.arange(start, end, FIVE)
    frames = {key: pd.DataFrame(np.nan, index=clock, columns=symbols) for key in FIELDS}
    amounts = pd.DataFrame(np.nan, index=clock, columns=symbols)
    funding_months = set()
    by_symbol = {s: [] for s in symbols}
    for r in manifest["archives"]:
        month = stamp(r["month"] + "-01")
        if month >= end or r["status"] != "verified":
            continue
        next_month = int((pd.Timestamp(month, unit="ms") + pd.offsets.MonthBegin()).timestamp() * 1000)
        df = read_archive(store, r)
        sym = r["symbol"]
        if r["kind"] == "fundingRate":
            t = df.calc_time.to_numpy()
            if not (np.all(t >= month) and np.all(t < next_month) and np.all(np.diff(t) > 0) and
                    np.isfinite(df.last_funding_rate).all() and df.funding_interval_hours.between(1, 24).all()):
                raise ValueError(f"Invalid funding {r['url']}")
            funding_months.add((sym, month))
            by_symbol[sym].extend(zip(t, df.last_funding_rate, df.funding_interval_hours))
            continue
        t = df.open_time.to_numpy()
        if (not np.all((t >= month) & (t < next_month) & (t % FIVE == 0)) or
                not np.all(np.diff(t) > 0) or not np.all(df.close_time == t + FIVE - 1) or
                not np.isfinite(df[list(FIELDS)]).all().all() or not (df.low > 0).all() or
                not (df.high >= df[["open", "close", "low"]].max(axis=1)).all() or
                not (df.low <= df[["open", "close"]].min(axis=1)).all() or
                not df.taker_buy_quote_volume.between(0, df.quote_volume + 1e-5).all()):
            raise ValueError(f"Invalid candle {r['url']}")
        for field in FIELDS:
            frames[field].loc[t, sym] = df[field].to_numpy()

    # Turnover uses all 288 native observations at UTC midnight. Missing or zero-volume
    # trade bars cannot establish stop/target ordering or supply filled subscriber prices.
    volume = frames["quote_volume"].groupby((clock // DAY + 1) * DAY).sum(min_count=288)
    hourly_clock = (clock // HOUR + 1) * HOUR
    active = frames["quote_volume"] > 0
    hours = {}
    for field, how in zip(FIELDS, ("first", "max", "min", "last", "sum", "sum"), strict=True):
        table = frames[field].where(active)
        grouped = table.groupby(hourly_clock)
        hours[field] = grouped.agg(how).where(grouped.count() == 12)
    eligible = pd.DataFrame(False, index=volume.index, columns=symbols)
    for month, panel in manifest["rosters"].items():
        names = [r["symbol"] for r in panel["constituents"] if r["symbol"]]
        first = stamp(month + "-01")
        nxt = int((pd.Timestamp(first, unit="ms") + pd.offsets.MonthBegin()).timestamp() * 1000)
        eligible.loc[(eligible.index >= first) & (eligible.index < nxt), names] = True
    # Columns are lexicographically sorted, giving the registered secondary key on ties.
    ranks = volume.where(eligible & (volume > 0)).rank(axis=1, ascending=False, method="first")
    ranks = ranks.reindex(hours["close"].index, method="ffill")
    ranks = ranks.where(ranks <= 25)
    funding = {}
    for sym in symbols:
        for m in sorted({r["month"] for r in manifest["archives"]}):
            first = stamp(m + "-01")
            if (sym, first) in funding_months:
                last = int((pd.Timestamp(first, unit="ms") + pd.offsets.MonthBegin()).timestamp() * 1000)
                amounts.loc[(clock >= first) & (clock < last), sym] = 0.
        settlements = sorted(by_symbol[sym])
        for i, (t, rate, interval) in enumerate(settlements):
            # Vendor timestamps occasionally have millisecond jitter. Treat settlement as
            # the named boundary; a trade opened there starts immediately after settlement.
            at = int(round(t / FIVE) * FIVE)
            if abs(t - at) > 60_000:
                raise ValueError("Unaligned funding settlement")
            if at < end and at in amounts.index:
                amounts.at[at, sym] = rate * frames["open"].at[at, sym]
            if i:
                previous = int(round(settlements[i - 1][0] / FIVE) * FIVE)
                due = previous + settlements[i - 1][2] * HOUR
                if at > due:
                    amounts.loc[(clock >= due) & (clock < at), sym] = np.nan
        if settlements:
            first, last = settlements[0], settlements[-1]
            amounts.loc[(clock < int(round(first[0] / FIVE) * FIVE)) |
                        (clock >= int(round(last[0] / FIVE) * FIVE) + last[2] * HOUR), sym] = np.nan
        else:
            amounts[sym] = np.nan
        funding[sym] = amounts[sym].to_numpy()
    native = {s: np.column_stack([frames[f][s].where(active[s]) for f in FIELDS[:4]]) for s in symbols}
    return Tape(start, symbols, hours, ranks.notna(), ranks, native, funding)
