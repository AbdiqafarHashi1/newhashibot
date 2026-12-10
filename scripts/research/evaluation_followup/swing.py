"""Transfer the existing 4H evaluator and audit purchase-date sensitivity."""
import argparse
import json
import multiprocessing
import subprocess
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from paths import OUT, PARENT, ROOT
from evaluation_replay import (HOUR, Signal, context, curve, digest, identity, market, packed, read_json,
                               simulate, starts)
from data import atomic_json, checksum
from evaluation import lineup
from transfer import NAME as SHOCK, shock
from crypto_prop_2step_signals import aggregate

DAY = 24*HOUR
PRIMARY = "crypto.launch-trend-pullback-48-1.5-5"
GENERATOR = ROOT/"scripts/research/mission1/personal-crypto-doubling-primary.ts"
SHARED = None


def primary_events(tape, start, end):
    frames = {}
    for s in ("BTCUSDT", "ETHUSDT", "SOLUSDT"):
        bars = aggregate(list(tape.trade[s].values()), 4)
        frames[s] = {"4h": [{**bar, "t": bar["t"]*1000} for bar in bars]}
    args = {"start": start*1000, "end": end*1000, "frames": frames}
    result = subprocess.run(["node", "--import", "tsx", str(GENERATOR)], cwd=ROOT, input=json.dumps(args),
                            capture_output=True, text=True, check=True)
    events = json.loads(result.stdout)
    grouped = defaultdict(list)
    for r in events:
        if r["strategy_id"] != PRIMARY or r["maximum_hold_ms"] != 192*4*HOUR*1000:
            raise ValueError("Unexpected source strategy or holding period")
        if not np.isclose(r["target"]-r["reference"], 5*(r["reference"]-r["stop"])):
            raise ValueError("Source 5R geometry differs")
        grouped[r["at"]//1000].append(Signal(r["symbol"], PRIMARY, r["side"], r["stop"]))
    return events, grouped


def btc_regime(tape, start):
    prices = tape.trade["BTCUSDT"]
    delta = prices[start-HOUR]["c"]/prices[start-30*DAY-HOUR]["c"]-1
    return "up" if delta > .05 else "down" if delta < -.05 else "flat"


def replay(job):
    label, cost = job
    window, tape, ctx, end, monthly, rotating, sources, freeze, specs, streams = SHARED
    raw, incumbent, trail, profile = ctx
    names = [] if label == "guarded" else [SHOCK if label == "shock-route" else PRIMARY]
    style = "standalone" if label == "swing-only" else "add"
    route = "loss_room" if label == "shock-route" else ""
    raw, offered = lineup(raw, incumbent, streams, names, style)
    dates = sorted(set(monthly + rotating))
    key = digest(dict(implementation=freeze, label=label, cost=cost, dates=dates, market=sources))
    destination = OUT/f"swing-{window}-{label}-{cost}.json.gz"
    if destination.exists() and read_json(destination)["id"] == key:
        return
    existing = {}
    origin = None
    if label in ("guarded", "shock-route"):
        market_name = "benchmark" if window == "benchmark" else "prior-2024"
        path = PARENT/"transfer"/f"{market_name}--eval-{'guarded' if label=='guarded' else 'loss_room'}--{cost}.json.gz"
        existing = {r["start"]: r for r in read_json(path)["cases"]}
        origin = dict(path=str(path.relative_to(ROOT)), sha256=checksum(path))
    fresh = [t for t in dates if t not in existing]
    result = simulate(tape, raw, offered, trail, profile, specs, fresh, end, cost, route)
    by_start = {**existing, **{r["start"]: r for r in result["cases"]}}
    cohorts = {"monthly": monthly, "rotating": rotating}
    scores = {name: curve([by_start[t] for t in times], end) for name, times in cohorts.items()}
    regimes = {}
    for name in ("down", "flat", "up"):
        group = [by_start[t] for t in rotating if btc_regime(tape, t) == name]
        if group:
            regimes[name] = curve(group, end)
    packed(destination, dict(id=key, inherited_monthly=origin, policy=result["policy"], stress=result["stress"],
                             route=route, cohorts=cohorts, scores=scores, regimes=regimes, new_cases=result["cases"]))
    score = scores["rotating"]
    print(window, label, cost, score["full"], score["curve"][30], score["total"], flush=True)


def load_cases(row):
    source = row["inherited_monthly"]
    cases = read_json(ROOT/source["path"])["cases"] if source else []
    return {r["start"]: r for r in [*cases, *row["new_cases"]]}


def summarize(window):
    def pair_bits(row):
        by_start = load_cases(row)
        bits = []
        for t in row["cohorts"]["rotating"]:
            ph = by_start[t]["phases"]
            bits.append((len(ph) == 2, len(ph) == 2 and ph[1]["passed_at"] <= t+30*DAY))
        return np.array(bits, dtype=int)
    rows = {}
    for cost in ("base", "combined"):
        control = read_json(OUT/f"swing-{window}-guarded-{cost}.json.gz")
        reference = pair_bits(control)
        rng = np.random.default_rng(288)
        n = len(reference)
        starts_ = rng.integers(0, n-5, size=(3000, int(np.ceil(n/6))))
        indices = (starts_[:, :, None]+np.arange(6)).reshape(3000, -1)[:, :n]
        for label in ("guarded", "shock-route", "swing-only", "swing-added"):
            path = OUT/f"swing-{window}-{label}-{cost}.json.gz"
            row = read_json(path)
            differences = (pair_bits(row)-reference)[indices].mean(axis=1)
            rows[f"{label}/{cost}"] = dict(scores=row["scores"], regimes=row["regimes"], receipt=checksum(path),
                paired_full_and_day30_delta_95pct=np.quantile(differences, [.025, .975], axis=0).tolist())
    atomic_json(OUT/f"swing-{window}.json", rows)


def run(window):
    tape, (start, _, end), sources = market(window)
    monthly = starts(window, start, end)
    rotating = list(range(start, end-90*DAY+1, 5*DAY))
    ident = identity([Path(__file__), GENERATOR, OUT/"SWING.md",
                      ROOT/"supabase/functions/_shared/launch-strategy-families.ts", ROOT/"package-lock.json"])
    ident["node"] = subprocess.check_output(["node", "--version"], text=True).strip()
    events, groups = primary_events(tape, start, end)
    packed(OUT/f"swing-{window}-events.json.gz", dict(identity=ident, archive_inputs=sources, events=events))
    specs, streams = shock(tape, start, end)
    specs[PRIMARY] = dict(id=PRIMARY, reward=5., hours=192*4)
    streams[PRIMARY] = groups
    global SHARED
    SHARED = (window, tape, context(tape, start, end), end, monthly, rotating, sources, ident, specs, streams)
    jobs = [(k, c) for k in ("guarded", "shock-route", "swing-only", "swing-added") for c in ("base", "combined")]
    with ProcessPoolExecutor(2, mp_context=multiprocessing.get_context("fork")) as pool:
        list(pool.map(replay, jobs))
    summarize(window)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", choices=("benchmark", "prior"), required=True)
    run(parser.parse_args().window)
