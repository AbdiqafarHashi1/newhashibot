"""Versioned Mission C adapter for the existing foundation checkpoint runner."""
import argparse
from collections import defaultdict
import gzip
import json
import platform
from pathlib import Path
import re
import subprocess
import sys

import numpy as np
import pandas as pd
from market import CONTROLS, PERIODS, Panel, SYMBOLS, declarations
from paper import Replay, stats
from quotes import CACHE, HERE, OUT, atomic_json, checksum, claim_usage, month_bounds
from campaign import fingerprint, screen_prepared


def compressed(path, obj):
    raw = json.dumps(obj, separators=(",", ":"), allow_nan=False).encode()
    path.write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))


def code_pins():
    files = set()
    queue = [*HERE.glob("*.py"), HERE / "native.mjs", HERE / "bridge.py",
             HERE.parent / "foundation/campaign.py", HERE.parent / "foundation/data.py",
             HERE.parent / "mission1/qualification_b_screen.py",
             Path("docs/research/mission1-20261202/qualification-b-protocol.json")]
    # Scope the simulation identity to executable dependencies; reporting changes have their own hash.
    queue = [p for p in queue if p.name in {"study.py", "paper.py", "market.py", "quotes.py", "native.mjs",
        "bridge.py", "campaign.py", "data.py", "qualification_b_screen.py", "qualification-b-protocol.json", "generation.py"}]
    while queue:
        p = Path(queue.pop()).resolve()
        if p in files:
            continue
        files.add(p)
        if p.suffix in (".ts", ".mjs"):
            for rel in re.findall(r"""from\s*['"](\.[^'"]+)['"]""", p.read_text()):
                queue.append(p.parent / rel)
    return {str(p.relative_to(Path.cwd())): checksum(p) for p in sorted(files)}


def pins(period):
    months, _, _ = PERIODS[period]
    inputs = {}
    for m in months:
        for market in ("fx", "gold"):
            claim_usage(CACHE, market, *month_bounds(m), "development", "Mission-C")
        for s in SYMBOLS:
            r = json.loads((CACHE / "quotes" / f"{s}-{m}.json").read_text())
            inputs[f"{s}-{m}"] = [r["archive_sha256"], r["rows_sha256"]]
    inputs["native_entry_stream"] = checksum(CACHE / f"native-{period}.json")
    return inputs


def run(period, generation, candidates):
    months, _, _ = PERIODS[period]
    dates = [month_bounds(months[0])[0], month_bounds(months[-1])[1]]
    context = dict(adapter="mission-c-exness-minute-v1", stage=3, market="fx", development_utc=dates,
                   phase=period, scoring=PERIODS[period][1:], code=code_pins(), data=pins(period),
                   runtimes=dict(python=platform.python_version(), numpy=np.__version__, pandas=pd.__version__,
                                 node=subprocess.check_output(["node", "-v"], text=True).strip()))
    plan = dict(adapter=context["adapter"], mechanisms=sorted({c["rule"] for c in candidates}),
                candidates=candidates, development_utc=dates,
                screen_gates=dict(min_completed=30, expectancy_above_r=0, min_pf=1.20))
    packet = dict(period=period)
    result = screen_prepared(plan, CACHE, context, packet, ["python", "scripts/research/commercial-c/study.py", "worker"])
    trials = []
    for summary in result["results"]:
        path = CACHE / "runs" / (summary["trial"] + ".json")
        trials.append(json.loads(path.read_text()))
    target = OUT / f"{generation}-{period}.json.gz"
    receipt = dict(context=context, plan=result["plan"], trials=trials)
    if target.exists():
        with gzip.open(target) as saved:
            original = json.load(saved)
        if original["plan"] != result["plan"]:
            compressed(CACHE / (result["plan"]+".json.gz"),receipt)
            def outcomes(rows):
                return [(t["candidate"],t["result"]) for t in rows]
            if outcomes(original["trials"]) != outcomes(trials):
                raise ValueError(f"Reproduction differs; both receipts retained: {target}, {result['plan']}")
            print("Matched original outcomes under a new execution identity; preserved original receipt.")
    else:
        compressed(target,receipt)
    print(period, generation, "executed", result["executed"], "reused", result["reused"], "pending", len(result["pending"]))


def get_entries(replay, cfg):
    if cfg.get("generation", 1) > 1:
        from generation import entries
        return entries(replay, cfg)
    return replay.entries(cfg["scope"], cfg["rule"], cfg["timeframe"], cfg["stop"])


def simulate(replay, e, cfg, delay, stress, detailed=False):
    if cfg.get("exit_policy", "full") != "full":
        from generation import alternative_exit
        return alternative_exit(replay, e, cfg, delay, stress, detailed)
    return replay.trade(e, cfg, delay, stress, detailed)


def worker():
    replay = None
    for line in sys.stdin:
        packet = json.loads(line)
        if replay is None:
            replay = Replay(Panel(packet["period"]))
        if packet["period"] != replay.panel.period:
            raise ValueError("Mixed worker interval")
        cfg = packet["candidate"]
        entries, funnel = get_entries(replay, cfg)
        base = [simulate(replay, e, cfg, 5, False) for e in entries]
        stress = [simulate(replay, e, cfg, 5, True) for e in entries]
        monthly = defaultdict(list)
        daily = defaultdict(float)
        tape = []
        for e, b, stressed in zip(entries, base, stress, strict=True):
            monthly[e["day"][:7]].append(b)
            daily[e["day"]] += b.get("net_r", 0)
            tape.append([e["at"], e["symbol"], e["side"], b["state"], b.get("net_r"), b.get("exit_at"),
                         stressed["state"], stressed.get("net_r")])
        result = dict(**stats(base), stress=stats(stress), monthly={k:stats(v) for k,v in monthly.items()},
                      daily_r=dict(daily), confirmed_by_day=dict(pd.Series([e["day"] for e in entries],
                      dtype=str).value_counts().items()), funnel=funnel, tape=tape)
        print(json.dumps(result, allow_nan=False, separators=(",", ":"), default=int), flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("action", choices=["worker", "declare", "run"])
    p.add_argument("--period", choices=PERIODS, default="discovery")
    p.add_argument("--generation", default="g1")
    args = p.parse_args()
    if args.action == "worker":
        worker()
    elif args.action == "declare":
        atomic_json(OUT / "g1.json", declarations())
    else:
        run(args.period, args.generation, json.loads((OUT / f"{args.generation}.json").read_text()))

