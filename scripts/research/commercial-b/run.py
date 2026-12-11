"""Freeze and checkpoint each strategy on discovery. Later folds require an explicit shortlist."""
import argparse
import gzip
import json
from pathlib import Path
import platform
import sys

import numpy as np
import pandas as pd

from acquire import HERE, ROOT, checksum, read_json, screen_prepared
from panel import load_panel
from subscriber import evaluate, FOLDS
from strategies import mechanisms, candidates


def write_gz(path, value):
    data = json.dumps(value, sort_keys=True, separators=(",",":"), allow_nan=False).encode()
    if path.exists():
        if gzip.decompress(path.read_bytes()) != data:
            raise ValueError(f"Frozen evidence differs: {path.name}. Replay in a separate checkout at its recorded revision.")
        return
    path.write_bytes(gzip.compress(data, mtime=0))


def experiment(gen, store=None):
    if gen == 1:
        return candidates(1), mechanisms
    if gen == 2:
        import generation2
        return generation2.candidates(), generation2.mechanisms
    if gen == 3:
        import generation3
        return generation3.candidates(), generation3.mechanisms
    if gen == 4:
        import generation4
        return generation4.candidates(), lambda tape: generation4.mechanisms(tape,store)
    if gen == 5:
        import generation5
        return generation5.candidates(), lambda tape: generation5.mechanisms(tape,store)
    if gen == 6:
        import generation6
        return generation6.candidates(), generation6.mechanisms
    raise ValueError("Undefined generation")


def worker():
    tape = streams = None
    for line in sys.stdin:
        packet = json.loads(line)
        if tape is None:
            tape = load_panel(Path(packet["store"]), FOLDS["discovery"][1])
            _, build = experiment(packet.get("generation", 1), Path(packet["store"]))
            streams = build(tape)
        result, _ = evaluate(tape, streams, [packet["candidate"]], "discovery")
        print(json.dumps(result, allow_nan=False),flush=True)


def discovery(store, gen):
    configs, _ = experiment(gen)
    if not configs:
        raise ValueError("Undefined generation")
    src = Path(__file__).resolve().parent
    sources = [src / name for name in ("acquire.py","panel.py","subscriber.py","strategies.py","run.py")]
    sources.extend(src.parent/"foundation"/name for name in ("campaign.py","data.py"))
    sources.extend(src / f"generation{i}.py" for i in range(2, gen + 1))
    if gen >= 4:
        sources.append(src / "premium.py")
    code = {str(p.relative_to(ROOT)):checksum(p) for p in sources}
    dates = ["2025-05-01T00:00:00Z","2025-09-01T00:00:00Z"]
    adapter = "mission-B-closed-hour-v1"
    plan = dict(adapter=adapter,development_utc=dates,mechanisms=sorted({c["family"] for c in configs}),
                candidates=configs,screen_gates=dict(min_completed=40,expectancy_above_r=0,min_pf=1.5))
    context = dict(adapter=adapter, market="crypto", stage=3, code=code,
                   data={"inputs.json":checksum(HERE/"inputs.json")}, development_utc=dates,
                   runtimes=dict(python=platform.python_version(),numpy=np.__version__,pandas=pd.__version__))
    if gen >= 4:
        context["data"]["premium-inputs.json"] = checksum(HERE/"premium-inputs.json")
    receipt = screen_prepared(plan,store,context,dict(store=str(store),generation=gen),["python",str(Path(__file__).relative_to(ROOT)),"worker"])
    rows = [read_json(store/"runs"/(r["trial"]+".json")) for r in receipt["results"]]
    write_gz(HERE/f"g{gen}-discovery.json.gz",dict(plan=receipt["plan"],context=context,rows=rows))
    for family in plan["mechanisms"]:
        group = [r["result"] for r in rows if r["candidate"]["family"] == family]
        best = max(group,key=lambda r:r["expectancy_r"])
        print(family, best["configs"], best["completed"], best["win_rate"],best["profit_factor"],best["expectancy_r"],flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["discovery","worker"])
    parser.add_argument("--store",type=Path)
    parser.add_argument("--generation",type=int,default=1)
    args = parser.parse_args()
    if args.mode == "worker":
        worker()
    elif args.store:
        discovery(args.store.resolve(), args.generation)
    else:
        parser.error("--store required")


if __name__ == "__main__":
    main()
