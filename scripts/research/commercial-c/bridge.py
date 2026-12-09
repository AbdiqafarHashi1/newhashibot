"""Build local inputs for the actual broker-family evaluator and VIP state machine."""
import argparse
import gzip
import json
import subprocess

from market import PERIODS, Panel, SYMBOLS, aggregate
from quotes import CACHE


def export(period):
    panel = Panel(period)
    series = {}
    for s in SYMBOLS:
        bars = aggregate(panel.quotes[s], 5)
        series[s] = [[int(t - 5), *row[:9]] for t, row in zip(bars.index, bars.to_numpy())]
    path = CACHE / f"bridge-{period}.json.gz"
    packet = dict(start=int(panel.start), end=int(panel.end), series=series)
    path.write_bytes(gzip.compress(json.dumps(packet, separators=(",", ":")).encode(), mtime=0))
    return path


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("period", choices=PERIODS)
    p.add_argument("--scanner", action="store_true")
    args = p.parse_args()
    src = export(args.period)
    dest = CACHE / f"native-{args.period}.json"
    subprocess.run(["node", "scripts/research/commercial-c/native.mjs", str(src), str(dest)], check=True)
    if args.scanner:
        subprocess.run(["node", "scripts/research/commercial-c/funnel.mjs", str(src),
                        str(CACHE / f"funnel-{args.period}.json")], check=True)

