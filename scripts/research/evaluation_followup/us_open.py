"""Screen US cash-open acceptance and failed breaks in 15-minute USD-M trades."""
import argparse
import csv
import io
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta
from math import isfinite
from pathlib import Path
from zipfile import ZipFile
from zoneinfo import ZoneInfo

from paths import OUT, STORE
from data import atomic_json, checksum, claim_usage, development_only, materialize, month_bounds, read_json
from evaluation_replay import WINDOWS, identity, market, packed
from pairs import score
from position_data import request

SYMBOLS = ("BTCUSDT", "ETHUSDT", "SOLUSDT")
NY = ZoneInfo("America/New_York")
QUARTER = 900
# NYSE closed and early-close dates. The latter are excluded from the experiment.
EXCLUDED = {
    2024: "01-01 01-15 02-19 03-29 05-27 06-19 07-03 07-04 09-02 11-28 11-29 12-24 12-25",
    2025: "01-01 01-09 01-20 02-17 04-18 05-26 06-19 07-03 07-04 09-01 11-27 11-28 12-24 12-25",
    2026: "01-01 01-19 02-16 04-03 05-25 06-19 07-03 09-07 11-26 11-27 12-24 12-25",
}


def sessions(a, b):
    day = date.fromisoformat(a)
    while day < date.fromisoformat(b):
        if day.weekday() < 5 and day.strftime("%m-%d") not in EXCLUDED[day.year].split():
            yield int(datetime.combine(day, time(9, 30), NY).timestamp())
        day += timedelta(days=1)


def data(window, fetch):
    _, a, _, b = WINDOWS[window]
    if window != "train" and not read_json(OUT/"us-open-freeze.json")["candidates"]:
        raise ValueError("No frozen US-session candidate to transfer")
    claim_usage(STORE, "crypto", a+"T00:00:00Z", b+"T00:00:00Z", "development", "evaluation-us-open")
    path = OUT/f"us-open-{window}-inputs.json"
    pinned = {r["urls"][0]: r for r in read_json(path)["objects"]} if path.exists() else {}
    if not fetch and not pinned:
        raise ValueError("Restore the registered quarter-hour data with --fetch first")
    jobs = []
    month = date.fromisoformat(a)
    while month < date.fromisoformat(b):
        label = month.strftime("%Y-%m")
        start, end = month_bounds(label)
        development_only(start, end)
        for s in SYMBOLS:
            url = f"https://data.binance.vision/data/futures/um/monthly/klines/{s}/15m/{s}-15m-{label}.zip"
            jobs.append((s, start, end, url))
        month = (month.replace(day=28)+timedelta(days=4)).replace(day=1)

    def load(job):
        symbol, start, end, url = job
        pin = (pinned[url]["sha256"] if pinned else request(url+".CHECKSUM").decode().split()[0])
        if not re.fullmatch(r"[0-9a-f]{64}", pin):
            raise ValueError("Invalid exchange SHA-256")
        obj = dict(venue="Binance", instrument=symbol, start=start, end_exclusive=end, path=None,
                   data_type="USD-M 15m klines", hash_unit="archive", sha256=pin, urls=[url])
        src = materialize(obj, STORE, fetch=fetch)
        bars = {}
        first = int(datetime.fromisoformat(start).timestamp())
        last = int(datetime.fromisoformat(end).timestamp())
        with ZipFile(src) as z, z.open(z.namelist()[0]) as raw:
            for row in csv.reader(io.TextIOWrapper(raw)):
                if not row[0].isdigit():
                    continue
                at = int(row[0])//1000
                o, h, l, c, v, buy = (float(row[i]) for i in (1, 2, 3, 4, 5, 9))
                if (at in bars or not first <= at < last or at % QUARTER or not all(map(isfinite,(o,h,l,c,v,buy)))
                        or not 0 < l <= min(o,c) <= max(o,c) <= h or not 0 <= buy <= v):
                    raise ValueError(f"Invalid quarter-hour bar in {url}")
                bars[at] = dict(o=o, h=h, l=l, c=c, volume=v, taker_buy=buy)
        obj["bars"] = len(bars)
        return obj, bars

    panel = {s: {} for s in SYMBOLS}
    objects = []
    with ThreadPoolExecutor(4) as pool:
        for obj, bars in pool.map(load, jobs):
            objects.append(obj)
            panel[obj["instrument"]].update(bars)
    receipt = dict(start=a, end_exclusive=b, symbols=SYMBOLS, objects=objects)
    if pinned and objects != list(pinned.values()):
        raise ValueError("Quarter-hour archive inventory differs from registered inputs")
    if not path.exists():
        atomic_json(path, receipt)
    return panel, path


def opportunity(bars, at, family):
    a, b, c = (bars[at+i*QUARTER] for i in range(3))
    h, l = max(a["h"], b["h"]), min(a["l"], b["l"])
    if h == l or not c["volume"]:
        return None
    mid = (h+l)/2
    imbalance = 2*c["taker_buy"]-c["volume"]
    if family == "acceptance":
        side = 1 if c["c"] > h else -1 if c["c"] < l else 0
        strength = max(c["c"]-h, l-c["c"])/(h-l)
        stop = mid
    else:
        if not l <= c["c"] <= h or (c["h"] > h) == (c["l"] < l):
            return None
        side = 1 if c["l"] < l and c["c"] > mid else -1 if c["h"] > h and c["c"] < mid else 0
        strength = max(c["h"]-h, l-c["l"])/(h-l)
        stop = c["l"] if side == 1 else c["h"]
    if side*imbalance <= 0:
        return None
    return dict(at=at+3*QUARTER, side=side, stop=stop, score=strength)


def closeout(bars, tape, event, reward, adverse):
    s, side, stop = event["symbol"], event["side"], event["stop"]
    fee, slip, extra = (.00075, .001, .0005) if adverse else (.0006, .0005, 0.)
    start = event["at"]+(QUARTER if adverse else 0)
    end = event["at"]+22*QUARTER  # 15:45 New York
    opening = bars[start]["o"]
    if side*(opening-stop) <= 0:
        return None
    entry = opening*(1+side*slip)
    target = entry+reward*(entry-stop)
    loss_fill = stop*(1-side*(slip+extra))
    risk = side*(entry-loss_fill)+fee*(entry+loss_fill)
    funding = 0.
    for t in range(start, end+1, QUARTER):
        bar = bars[t]
        if t > start and t in tape.funding[s]:
            funding -= side*tape.mark[s][t]["o"]*tape.funding[s][t][1]
        adverse_extreme, favorable = (bar["l"],bar["h"]) if side > 0 else (bar["h"],bar["l"])
        if side*(bar["o"]-stop) <= 0:
            raw, reason, ended = bar["o"], "gap-stop", t
        elif side*(bar["o"]-target) >= 0:
            raw, reason, ended = target, "target", t
        elif t == end:
            raw, reason, ended = bar["o"], "session-close", t
        elif side*(adverse_extreme-stop) <= 0:
            raw, reason, ended = stop, "stop", t+QUARTER
        elif side*(favorable-target) >= 0:
            raw, reason, ended = target, "target", t+QUARTER
        else:
            continue
        fill = raw*(1-side*(slip+(extra if reason.endswith("stop") else 0.)))
        friction = abs(entry-opening)+abs(fill-raw)
        fees = fee*(entry+fill)
        return dict(at=start, ended=ended, symbol=s, side=side, entry=entry, exit=fill, stop=stop, target=target,
                    reason=reason, gross=side*(raw-opening)/risk, fees=fees/risk, slippage=friction/risk,
                    funding=funding/risk, net=(side*(fill-entry)-fees+funding)/risk)


def run(window, fetch, inputs_only):
    panel, manifest = data(window, fetch)
    if inputs_only:
        return
    tape, dates, src = market(window)
    _, a, _, b = WINDOWS[window]
    specs = ([dict(family=f, reward=r) for f in ("acceptance","failed-break") for r in (1.5,3.)]
             if window == "train" else read_json(OUT/"us-open-freeze.json")["candidates"])
    decisions, missing = {}, []
    for at in sessions(a, b):
        # Signal selection uses only the three closed bars. An incomplete execution tape
        # is an input failure, never a future-availability filter on the candidate.
        if any(t not in panel[s] for s in SYMBOLS for t in range(at, at+26*QUARTER, QUARTER)):
            missing.append(at)
            continue
        for family in sorted({spec["family"] for spec in specs}):
            offers = []
            for s in SYMBOLS:
                event = opportunity(panel[s], at, family)
                if event:
                    offers.append(dict(event, symbol=s))
            decisions.setdefault(family, []).append(dict(open=at, offers=sorted(offers,key=lambda e:(-e["score"],e["symbol"]))))
    if missing:
        raise ValueError(f"Missing scheduled execution data on {len(missing)} sessions")
    rows = []
    for spec in specs:
        row = dict(candidate=spec, scores={}, trades={})
        for cost in ("base", "adverse"):
            all_trades, halves = [], []
            for i, (lo, hi) in enumerate(zip(dates, dates[1:])):
                first = lo+(3*86400 if i or window=="internal" else 0)
                group = []
                for day in decisions[spec["family"]]:
                    if day["offers"] and first <= day["open"] < hi:
                        event = day["offers"][0]
                        result = closeout(panel[event["symbol"]], tape, event, spec["reward"], cost=="adverse")
                        if result:
                            group.append(result)
                halves.append(score(group,lo)["mean"])
                all_trades.extend(group)
            row["scores"][cost] = dict(score(all_trades,dates[0]), halves=halves)
            row["trades"][cost] = all_trades
        base, adverse = row["scores"].values()
        row["gate"] = (base["n"] >= 30 and (base["pf"] or 0) >= 1.1 and min(base["halves"]) > 0
                       and base["drop_best"] > 0 and adverse["net"] > 0)
        print(window, spec, base["n"], round(base["net"],2), round(adverse["net"],2), row["gate"], flush=True)
        rows.append(row)
    path = OUT/f"us-open-{window}.json.gz"
    ident = identity([Path(__file__), Path(__file__).with_name("pairs.py"), OUT/"US_OPEN.md", manifest])
    packed(path, dict(identity=ident, hourly_inputs=src, decisions=decisions, rows=rows))
    if window == "train":
        winners = {}
        for r in sorted((r for r in rows if r["gate"]), key=lambda r: (-min(r["scores"]["base"]["halves"]),
                                                                       -r["scores"]["base"]["pf"])):
            winners.setdefault(r["candidate"]["family"],r["candidate"])
        atomic_json(OUT/"us-open-freeze.json",dict(candidates=list(winners.values()),development_sha256=checksum(path)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", required=True, choices=("train","internal","prior"))
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--inputs-only", action="store_true")
    args = parser.parse_args()
    run(args.window, args.fetch, args.inputs_only)
