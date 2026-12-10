"""Score the prespecified spot filters at the original perpetual event clocks."""
import argparse
from collections import Counter
from copy import copy
from pathlib import Path

import numpy as np
import pandas as pd

from paths import OUT, PARENT
from evaluation_replay import (HOUR, context, digest, features, identity, market, packed, read_json,
                               simulate, starts, stream)
from data import atomic_json
from evaluation import lineup
from screen import metrics, outcomes
from spot_data import ASSETS, MANIFEST, PANEL, verify
from transfer import NAME

ARMS = ("parent", "confirmed", "divergent")


def venue_scores(data, clock):
    close = data.pivot(index="at", columns=["venue", "asset"], values="close").reindex(clock)
    returns = np.log(close).diff()
    scale = returns.rolling(48).std().shift().clip(lower=.0001)
    z = returns / scale
    return pd.DataFrame({v: z[v][list(ASSETS)].median(axis=1, skipna=False)
                         for v in ("binance", "coinbase")}, index=clock)


def classify(scores, at, entry_side):
    # The original shock bar opens three hours before the actionable opening.
    shock_at = at - 3*HOUR
    if shock_at not in scores.index or shock_at + HOUR + 60 > at:
        return "missing"
    row = -entry_side * scores.loc[shock_at].to_numpy()
    if not np.isfinite(row).all():
        return "missing"
    if (row >= 1.).all():
        return "confirmed"
    if (row < 1.).all():
        return "divergent"
    return "mixed"


def filtered_panel(panel, directions):
    masked = copy(panel)
    masked.directions = lambda family, tier: directions
    return masked


def standalone(panel, spec, folds, embargo_first):
    runs = {}
    for stress in (False, True):
        halves = []
        for n, (a, b) in enumerate(zip(folds, folds[1:])):
            low = a + (72*HOUR if n or embargo_first else 0)
            halves.append(outcomes(panel, spec, low, b, stress)[0])
        frame = pd.concat(halves, ignore_index=True)
        runs["adverse" if stress else "base"] = (frame, [metrics(part) for part in halves])
    return runs


def run(window):
    if window == "internal":
        raise ValueError("Internal spot account cohorts use the original benchmark warmup")
    verify()
    tape, dates, archive_hash = market(window)
    start, mid, end = dates
    panel = features(tape)
    spec = next(s for s in read_json(PARENT / "internal-freeze.json")["candidates"] if s["id"] == NAME)
    original = panel.directions(spec["family"], spec["tier"])
    scores = venue_scores(pd.read_csv(PANEL), panel.clock)
    parents = stream(panel, spec, start, end)
    labels = {}
    rows = []
    for at, group in parents.items():
        for signal in group:
            key = (at, signal.symbol)
            labels[key] = bucket = classify(scores, at, signal.side)
            pair = scores.loc[at - 3*HOUR]
            rows.append(dict(at=at, symbol=signal.symbol, side=signal.side, stop=signal.stop, group=bucket,
                             scores=[float(s) if np.isfinite(s) else None for s in pair]))
    raw, offered, trail, profile = context(tape, start, end)
    purchases = starts(window, start, end)
    # Benchmark standalone confirmation is limited to the internal fold, unlike the all-start accounts.
    spans = (mid, 1777593600, end) if window == "benchmark" else dates
    ident = identity([Path(__file__), OUT/"PROTOCOL.md", MANIFEST])
    ident.update(archive_inputs=archive_hash, normalized_spot=read_json(MANIFEST)["normalized_sha256"])
    packet = dict(window=window, identity=ident, events=rows, count=dict(Counter(labels.values())), arms={})
    for label in ARMS:
        filtered = panel
        if label != "parent":
            chosen = original*0
            for (at, symbol), bucket in labels.items():
                if bucket == label:
                    chosen.at[at-HOUR, symbol] = original.at[at-HOUR, symbol]
            filtered = filtered_panel(panel, chosen)
        runs = standalone(filtered, spec, spans, window == "benchmark")
        leg = dict(signal={}, accounts={})
        for cost, (trades, halves) in runs.items():
            leg["signal"][cost] = dict(total=metrics(trades), halves=halves)
            if label == "parent":
                delay = HOUR if cost == "adverse" else 0
                buckets = [labels[(r.entry_at-delay, r.symbol)] for r in trades.itertuples()]
                leg["signal"][cost]["attribution"] = {
                    str(k): metrics(chunk) for k, chunk in trades.groupby(buckets)} if buckets else {}
        raw_arm, offers_arm = lineup(raw, offered, {NAME: stream(filtered, spec, start, end)}, (NAME,), "add")
        for cost in ("base", "combined"):
            acct = simulate(tape, raw_arm, offers_arm, trail, profile, {NAME: spec}, purchases, end, cost, "loss_room")
            if label == "parent" and window != "train":
                source = "benchmark" if window == "benchmark" else "prior-2024"
                old = read_json(PARENT / f"transfer/{source}--eval-loss_room--{cost}.json.gz")
                for a, b in zip(acct["cases"], old["cases"], strict=True):
                    if any(a[k] != b[k] for k in ("start", "phases", "failure", "failure_at", "entries")):
                        raise ValueError(f"Parent replay diverged from archive at {a['start']}")
            acct["id"] = digest(dict(identity=ident, window=window, label=label, scenario=cost, purchases=purchases))
            path = OUT / f"spot-{window}-{label}-{cost}.json.gz"
            packed(path, acct)
            leg["accounts"][cost] = dict(file=path.name, score=acct["score"], id=acct["id"])
        packet["arms"][label] = leg
        s = leg["accounts"]["base"]["score"]
        print(window, label, "base/early/total", s["full"], s["curve"][30], s["total"],
              "adverse signal", round(leg["signal"]["adverse"]["total"]["expectancy_r"], 3), flush=True)
    atomic_json(OUT / f"spot-{window}.json", packet)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", choices=("train", "benchmark", "prior"), required=True)
    run(parser.parse_args().window)
