"""Replay the frozen Mission 1.3 comparison through the existing account runner."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
from itertools import product
import json
import math
from pathlib import Path
import subprocess


EVIDENCE = Path("docs/research/mission1-forex-20261203")
DATA = Path(".tmp/mission1-forex")
BUNDLE = Path(".tmp/m1-forex-audit.mjs")


def restore_data():
    DATA.mkdir(parents=True, exist_ok=True)
    for manifest_path in sorted((EVIDENCE / "data").glob("*.manifest.json")):
        manifest = json.loads(manifest_path.read_bytes())
        name = manifest_path.name.removesuffix(".manifest.json")
        rows = gzip.decompress((manifest_path.parent / f"{name}.json.gz").read_bytes())
        if hashlib.sha256(rows).hexdigest() != manifest["rowsSha256"]:
            raise ValueError(f"Corrupt retained quote bars: {name}")
        (DATA / f"{name}.json").write_bytes(rows)
        (DATA / manifest_path.name).write_bytes(manifest_path.read_bytes())


def audit(summary, receipts):
    if len(receipts) != 18 or summary.keys() != receipts.keys():
        raise ValueError("Missing or unexpected replay reports")
    closed_count = 0
    for name, report in receipts.items():
        if name.endswith("-stress") and report["signalSnapshots"] != receipts[
            name.removesuffix("-stress") + "-base"
        ]["signalSnapshots"]:
            raise ValueError(f"Changed signal path under cost stress: {name}")
        for account, expected in zip(report["accounts"], summary[name], strict=True):
            metrics = account["metrics"]
            trades = account["trades"]
            if metrics != expected["metrics"] or len(trades) != metrics["closedTrades"]:
                raise ValueError(f"Account summary mismatch: {name}")
            if len({trade["id"] for trade in trades}) != len(trades):
                raise ValueError(f"Duplicate trade: {name}")
            for trade in trades:
                net = trade["gross"] - trade["costs"] - trade["funding"]
                if not math.isclose(net, trade["net"], abs_tol=1e-8):
                    raise ValueError(f"Trade cash mismatch: {name}, {trade['id']}")
            realized = sum(trade["net"] for trade in trades)
            if not math.isclose(realized, metrics["realizedNet"], abs_tol=1e-8):
                raise ValueError(f"Realized cash mismatch: {name}")
            if not metrics["openPositions"] and not math.isclose(
                account["capital"] + realized, metrics["endingEquity"], abs_tol=1e-8
            ):
                raise ValueError(f"Ending equity mismatch: {name}")
            closed_count += len(trades)
    return closed_count


def replay(case):
    (lineup, symbols, strategies), (window, dates), (cost, assumptions) = case
    stem = f"{lineup}-{window}-{cost}"
    output = DATA / f"{stem}.json"
    arguments = {
        "venue": "exness",
        "symbols": symbols,
        "strategyIds": strategies,
        "months": "2026-02,2026-03",
        "frames": "5,15,60,240",
        "start": dates[0] + "T00:00:00Z",
        "end": dates[1] + "T00:00:00Z",
        "data": str(DATA),
        "out": str(output),
        "balances": "500,5000",
        "risks": ".5",
        "leverage": "30",
        "commission": assumptions["commission_usd_per_lot_per_side"],
        "slippage": assumptions["slippage_bps_per_side"],
        "dailyCarry": assumptions["daily_carry_reserve"],
        "checkpointEvery": 1440,
    }
    with (DATA / f"{stem}.log").open("w") as log:
        subprocess.run(
            ["node", str(BUNDLE), *(f"{key}={value}" for key, value in arguments.items())],
            stdout=log, stderr=subprocess.STDOUT, check=True,
        )
    report = json.loads(output.read_bytes())
    if report["status"] != "COMPLETED":
        raise ValueError(f"Incomplete replay: {stem}")
    accounts = [
        {key: account[key] for key in ("capital", "riskPct", "metrics")}
        for account in report["accounts"]
    ]
    return stem, accounts, report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=3)
    args = parser.parse_args()
    restore_data()
    protocol = json.loads((EVIDENCE / "protocol.json").read_bytes())
    gbp, yen = protocol["strategies"]
    lineups = [
        ("gbp", "GBPUSD", gbp),
        ("yen", "USDJPY", yen),
        ("combined", "GBPUSD,USDJPY", f"{gbp},{yen}"),
    ]
    windows = zip(("feb", "mar", "continuous"), protocol["windows_utc"], strict=True)
    costs = [(key, protocol[key]) for key in ("base", "stress")]
    summary, receipts = {}, {}
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        for stem, accounts, report in pool.map(replay, product(lineups, windows, costs)):
            summary[stem] = accounts
            receipts[stem] = report
            print(stem, flush=True)
    print(f"Audited {audit(summary, receipts)} closed trade receipts", flush=True)
    (EVIDENCE / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    (EVIDENCE / "receipts.json.gz").write_bytes(
        gzip.compress(json.dumps(receipts, separators=(",", ":")).encode(), mtime=0)
    )


if __name__ == "__main__":
    main()
