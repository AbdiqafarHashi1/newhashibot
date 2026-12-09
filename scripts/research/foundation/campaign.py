"""Checkpoint a bounded Stage 3 development screen. Identical worktrees can share a local store."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import platform
import subprocess

from data import ROOT, RESEARCH, POLICY, atomic_json, checksum, claim_usage, development_only, locked, materialize, millis, read_json, records

HERE = Path(__file__).resolve().parent
DEFAULT_PLAN = RESEARCH / "commercial-foundation/smoke-plan.json"
ADAPTER = HERE / "proposal-screen.mjs"


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def code_identity():
    files = {Path(__file__), HERE / "data.py", ROOT / "scripts/research/mission1/qualification_b_screen.py", POLICY}
    pending = [ADAPTER]
    while pending:
        path = pending.pop().resolve()
        if path in files:
            continue
        files.add(path)
        for spec in re.findall(r"""\bfrom\s+['"](\.[^'"]+)['"]""", path.read_text()):
            pending.append(path.parent / spec)
    return {str(p.relative_to(ROOT)): checksum(p) for p in sorted(files)}


def prepare(plan, store):
    start, end = plan["development_utc"]
    development_only(start, end)
    if plan["adapter"] != "retained-vip-proposals" or plan["development_utc"] != [
        "2025-05-01T00:00:00Z", "2025-08-01T00:00:00Z"
    ]:
        raise ValueError("Unsupported adapter or interval for these frozen proposals")
    prices = {}
    pins = {}
    for row in records():
        if row["venue"] == "Binance" and row["path"] and row["timeframe"] == "15m":
            if millis(row["start"]) != millis(start) or millis(row["end_exclusive"]) != millis(end):
                raise ValueError("Price scope differs from proposal scope")
            path = materialize(row, store)
            prices[row["instrument"]] = str(path.relative_to(ROOT))
            pins[prices[row["instrument"]]] = row["sha256"]
    proposals = "docs/research/mission1-qualification-b-20261202/signals.json.gz"
    if set(prices) != {"BTCUSDT", "ETHUSDT", "SOLUSDT"} or checksum(ROOT / proposals) != plan["proposal_archive_sha256"]:
        raise ValueError("Frozen universe or proposals changed")
    pins[proposals] = plan["proposal_archive_sha256"]
    inputs = dict(prices=prices, proposals=proposals)
    context = dict(adapter=plan["adapter"], market="crypto", stage=3, code=code_identity(), data=pins,
                   development_utc=plan["development_utc"], runtimes=dict(python=platform.python_version(),
                       node=subprocess.check_output(["node", "--version"], text=True).strip()))
    packet = dict(start=millis(start), end=millis(end), inputs=inputs)
    return context, packet


def screen(plan, store, limit=None):
    context, packet = prepare(plan, store)
    return screen_prepared(plan, store, context, packet, ["node", str(ADAPTER.relative_to(ROOT))], limit)


def screen_prepared(plan, store, context, packet, command, limit=None):
    """Run a mission's frozen JSON-lines worker on verified inputs with shared claims and checkpoints."""
    if (context.get("adapter") != plan["adapter"] or context.get("stage") != 3 or
            not context.get("data") or not context.get("code") or not context.get("runtimes") or
            context.get("development_utc") != plan["development_utc"]):
        raise ValueError("The prepared screen requires a matching adapter, date interval and data/code pins")
    if not command or not isinstance(command, list) or any(not isinstance(arg, str) for arg in command):
        raise ValueError("A versioned worker command is required")
    if limit is not None and (not isinstance(limit, int) or limit < 0):
        raise ValueError("Trial limit must be a nonnegative integer")
    context = dict(context, worker_argv=command, runner_sha256=checksum(Path(__file__)))
    claim_usage(store, context["market"], *context["development_utc"], "development", context["adapter"])
    plan_id = fingerprint(dict(plan=plan, context=context))
    keys = [fingerprint(dict(context=context, candidate=c)) for c in plan["candidates"]]
    atomic_json(store / "plans" / (plan_id + ".json"), dict(plan=plan, trials=keys, context=context))
    # An append-only usage entry survives interruption before the first candidate finishes.
    atomic_json(store / "usage" / (plan_id + ".json"),
                dict(plan=plan_id, purpose="development", dates=context["development_utc"], data=context["data"]))
    worker = None
    new = reused = 0
    done = []
    try:
        for key, candidate in zip(keys, plan["candidates"], strict=True):
            receipt = store / "runs" / (key + ".json")
            with locked(store / "locks" / key):
                if receipt.is_file():
                    row = read_json(receipt)
                    if row["trial"] != key or row["context_sha256"] != fingerprint(context) or row["candidate"] != candidate:
                        raise ValueError(f"Checkpoint mismatch for {key}")
                    reused += 1
                elif limit is not None and new >= limit:
                    continue
                else:
                    if worker is None:
                        worker = subprocess.Popen(command, cwd=ROOT, text=True,
                                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE)
                    worker.stdin.write(json.dumps(dict(packet, candidate=candidate)) + "\n")
                    worker.stdin.flush()
                    reply = worker.stdout.readline()
                    if not reply:
                        raise RuntimeError(f"Adapter failed on {key}; the predeclared trial remains pending")
                    result = json.loads(reply)
                    row = dict(trial=key, context_sha256=fingerprint(context), candidate=candidate, result=result)
                    atomic_json(receipt, row)
                    new += 1
                result = row["result"]
                gates = plan["screen_gates"]
                adequate = result["completed"] >= gates["min_completed"]
                passes = adequate and result["expectancy_r"] > gates["expectancy_above_r"] and (
                    result["profit_factor"] is not None and result["profit_factor"] >= gates["min_pf"])
                done.append(dict(trial=key, stage4="review execution and chronology" if passes else
                                 "diagnose or retire", completed=result["completed"], net_r=result["net_r"]))
    finally:
        if worker is not None:
            worker.stdin.close()
            worker.stdout.close()
            worker.wait(timeout=20)
    completed = {r["trial"] for r in done}
    return dict(plan=plan_id, requested=len(keys), unique=len(set(keys)), mechanisms=len(set(plan["mechanisms"])),
                executed=new, reused=reused, pending=sorted(set(keys) - completed), results=done)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", required=True, type=Path)
    parser.add_argument("--plan", type=Path, default=DEFAULT_PLAN)
    parser.add_argument("--limit", type=int, help="Maximum new trials this pass")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 0:
        parser.error("--limit must be nonnegative")
    print(json.dumps(screen(read_json(args.plan), args.store, args.limit), indent=2))


if __name__ == "__main__":
    main()
