"""Rescore promising one-leg counterfactuals under their own causal occupancy."""
import argparse
from pathlib import Path

from paths import OUT
from evaluation_replay import HOUR, digest, features, identity, market, packed
from data import atomic_json, checksum, read_json
from pairs import score, signals, trade

SPECS = (("carry", 72), ("reclaim", 24), ("reclaim", 72))


def run(window):
    tape, dates, src = market(window)
    events = signals(features(tape), dates[0], dates[-1])
    specs = ([dict(family=f, hours=h) for f, h in SPECS] if window == "train"
             else read_json(OUT/"single-freeze.json")["candidates"])
    ident = identity([Path(__file__), Path(__file__).with_name("pairs.py"), OUT/"SINGLE_LEG.md", OUT/"PAIRS.md"])
    ident.update(perpetual_inputs=src, dates=dates)
    rows = []
    for spec in specs:
        row = dict(candidate=spec, id=digest(dict(context=ident, spec=spec)), scores={}, trades={})
        for cost in ("base", "adverse"):
            all_trades, halves = [], []
            for part, (lo, hi) in enumerate(zip(dates, dates[1:])):
                available = lo + (72*HOUR if part or window == "internal" else 0)
                segment = []
                for event in events[spec["family"]]:
                    if event["at"] < available or event["at"]+(spec["hours"]+1)*HOUR >= hi:
                        continue
                    result = trade(tape, event, spec["hours"], cost == "adverse", False)
                    if result:
                        segment.append(result)
                        available = result["ended"]
                halves.append(score(segment, lo)["mean"])
                all_trades.extend(segment)
            row["scores"][cost] = {**score(all_trades, dates[0]), "halves": halves}
            row["trades"][cost] = all_trades
        base, stress = row["scores"].values()
        row["gate"] = (base["n"] >= 30 and (base["pf"] or 0.) >= 1.1 and min(base["halves"]) > 0
                       and base["drop_best"] > 0 and stress["net"] > 0)
        rows.append(row)
        print(window, spec, base["n"], round(base["net"], 2), round(stress["net"], 2),
              [round(v, 3) for v in base["halves"]], row["gate"], flush=True)
    path = OUT/f"single-{window}.json.gz"
    packed(path, dict(identity=ident, rows=rows))
    if window == "train":
        best = {}
        for r in sorted((r for r in rows if r["gate"]), key=lambda r: (-min(r["scores"]["base"]["halves"]),
                                                                        -r["scores"]["base"]["pf"])):
            best.setdefault(r["candidate"]["family"], r["candidate"])
        atomic_json(OUT/"single-freeze.json", dict(candidates=list(best.values()), development_sha256=checksum(path)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", required=True, choices=("train", "internal", "prior"))
    run(parser.parse_args().window)
