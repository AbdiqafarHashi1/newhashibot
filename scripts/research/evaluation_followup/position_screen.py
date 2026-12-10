"""Positioning-led futures discovery and transfer under the Mission A screen."""
import argparse
from copy import copy
from pathlib import Path

import numpy as np
import pandas as pd

from paths import OUT
from evaluation_replay import HOUR, digest, features, identity, market, packed, read_json
from data import atomic_json, checksum
from position_data import paths, verify
from screen import eligible, metrics, outcomes
from signals import configs

FAMILIES = ("flush_reclaim", "squeeze_refill", "crowd_trap", "position_absorption")


def scaled(values, window, floor):
    previous = values.shift()
    return (values - previous.rolling(window).mean()) / previous.rolling(window).std().clip(lower=floor)


def align_snapshots(data, panel):
    frames = {}
    observation = panel.clock + HOUR - 600
    for feature in ("oi", "accounts", "top_positions"):
        exact = data.pivot(index="snapshot", columns="symbol", values=feature)
        exact = exact.reindex(index=observation, columns=panel.symbols).set_axis(panel.clock)
        frames[feature] = np.log(exact.where(exact > 0))
    return frames


def positions(panel, observed, family, tier):
    t = (1., 1.5)[tier]
    c, h, l = (panel.p[k] for k in ("close", "high", "low"))
    logc = np.log(c)
    oi, retail, top = (observed[k] for k in ("oi", "accounts", "top_positions"))
    location = (2*c-h-l)/(h-l).replace(0, np.nan)
    impulse = logc.diff(3).shift() / (np.sqrt(3)*panel.vol.shift())
    if family in ("flush_reclaim", "squeeze_refill"):
        side = np.sign(impulse)
        shock = (impulse.abs() > 1.4*t) & (oi.diff(3).shift() < -.015*t)
        if family == "flush_reclaim":
            side = -side
            keep = shock & (side*panel.z > .45) & (side*location > .25)
        else:
            keep = shock & (oi.diff() > .001) & (side*panel.z > .35) & (side*location > .4)
    elif family == "crowd_trap":
        crowded = scaled(retail, 168, .005).shift()
        side = -np.sign(crowded)
        trapped = (crowded.abs() > 1.1*t) & (oi.diff(6).shift() > .008*t)
        escape = ((side > 0) & (c > h.rolling(6).max().shift())) | ((side < 0) & (c < l.rolling(6).min().shift()))
        keep = trapped & escape & (side*location > .35)
    elif family == "position_absorption":
        change = scaled(top.diff(12), 168, .005).shift()
        side = np.sign(change)
        opposite = (change.abs() > 1.2*t) & (side*retail.diff(12).shift() < -.01)
        compressed = logc.diff(12).abs().shift() < 1.25*np.sqrt(12)*panel.vol.shift()
        escape = ((side > 0) & (c > h.rolling(3).max().shift())) | ((side < 0) & (c < l.rolling(3).min().shift()))
        keep = opposite & compressed & escape
    else:
        raise ValueError(f"Unknown positioning mechanism {family}")
    return side.where(keep, 0).fillna(0)


def measure(panel, spec, dates, embargo_first):
    base, adverse, opportunities = [], [], 0
    for half, (a, b) in enumerate(zip(dates, dates[1:])):
        lo = a + (72*HOUR if half or embargo_first else 0)
        frame, count = outcomes(panel, spec, lo, b)
        stressed, _ = outcomes(panel, spec, lo, b, True)
        base.append(frame)
        adverse.append(stressed)
        opportunities += count
    frame = pd.concat(base, ignore_index=True)
    summary = metrics(frame)
    def blocks(days):
        length = days*86400
        sums = frame.groupby((frame.exit_at-dates[0])//length).net.sum()
        return [float(sums.get(i, 0)) for i in range(1+(dates[-1]-dates[0]-1)//length)]
    summary.update(raw=opportunities, halves=[metrics(f)["expectancy_r"] for f in base],
                   half_counts=[len(f) for f in base], adverse=metrics(pd.concat(adverse, ignore_index=True)),
                   blocks=blocks(30), weeks=blocks(7))
    return summary


def nominate(rows):
    passing = sorted((r for r in rows if r["development_gate"]),
                     key=lambda r: (-min(r["result"]["halves"]), -r["result"]["profit_factor"], r["candidate"]["id"]))
    winners = {}
    for item in passing:
        spec = item["candidate"]
        winners.setdefault(spec["family"], spec)
    return list(winners.values())[:3]


def run(window):
    verify(window)
    tape, dates, archive_hash = market(window)
    panel = features(tape)
    data_file, manifest = paths(window)
    observed = align_snapshots(pd.read_csv(data_file), panel)
    candidates = configs(FAMILIES) if window == "train" else read_json(OUT/"position-freeze.json")["candidates"]
    evidence = identity([Path(__file__), OUT/"POSITIONING.md", manifest, Path(__file__).with_name("position_data.py")])
    evidence.update(archive_inputs=archive_hash, dates=dates, normalized_positions=read_json(manifest)["normalized_sha256"])
    panels, rows = {}, []
    for spec in candidates:
        key = spec["family"], spec["tier"]
        if key not in panels:
            selected = copy(panel)
            side = positions(panel, observed, *key)
            selected.directions = lambda family, tier, fixed=side: fixed
            panels[key] = selected
        summary = measure(panels[key], spec, dates, window == "internal")
        row = dict(candidate=spec, result=summary, id=digest(dict(candidate=spec, context=evidence, window=window)))
        if window == "train":
            row["development_gate"] = eligible(row)
        rows.append(row)
    path = OUT / f"position-{window}-screen.json.gz"
    packed(path, dict(identity=evidence, rows=rows))
    if window == "train":
        winners = nominate(rows)
        atomic_json(OUT/"position-freeze.json", dict(candidates=winners, development_sha256=checksum(path)))
        print(f"{sum(r['development_gate'] for r in rows)}/{len(rows)} eligible. Nominees", [s["id"] for s in winners])
    for row in sorted(rows, key=lambda r: -min(r["result"]["halves"]))[:6]:
        v = row["result"]
        print(row["candidate"]["id"], v["completed"], round(v["net_r"], 2), round(v["adverse"]["net_r"], 2),
              [round(x, 3) for x in v["halves"]])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", choices=("train", "prior", "internal"), required=True)
    run(parser.parse_args().window)
