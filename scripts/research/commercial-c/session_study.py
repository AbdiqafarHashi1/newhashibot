"""Checkpoint new Mission C screens against hash-pinned development blocks."""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
import platform
import sys

import numpy as np
import pandas as pd

from market import Panel, PERIODS, SYMBOLS
from paper import Replay, stats
from portfolio import select_events
from quotes import CACHE, OUT, HERE, atomic_json, checksum, claim_usage, month_bounds
from score import block_uncertainty, freq
from session_value import SessionEntries, declarations
from study import code_pins, compressed, fingerprint, screen_prepared

REPORT = Path("docs/research/commercial-C-20261210")
SCENARIOS = (("0", 0, False), ("5", 5, False), ("15", 15, False),
             ("5_stress", 5, True), ("15_stress", 15, True))
GOLD_CONTROL = dict(scope="gold", rule="three_gold")
GOLD_FILTER = dict(scope="gold", rule="outside_value")


def read_gz(path):
    with gzip.open(path) as src:
        return json.load(src)


def summarize(events, selected, rejected, funnel, dates):
    scenarios = {}
    for key, _, _ in SCENARIOS:
        outcomes = [e["outcomes"][key] for e in selected]
        fills = [e for e in selected if "net_r" in e["outcomes"][key]]
        scenarios[key] = dict(**stats(outcomes), frequency=freq(dates, fills))
    def stats_for(field, group):
        return {v: stats([e["outcomes"]["5"] for e in selected if group(e[field]) == v])
                for v in sorted({group(e[field]) for e in selected})}
    months = sorted({d[:7] for d in dates})
    monthly = {m: stats([e["outcomes"]["5"] for e in selected if e["day"].startswith(m)]) for m in months}
    daily = {d: stats([e["outcomes"]["5"] for e in selected if e["day"] == d]) for d in dates}
    assert len(set(e["identity"] for e in events)) == len(events) == len(selected) + len(rejected)
    return dict(**scenarios["5"], scenarios=scenarios, funnel=funnel, rejections=dict(Counter(r["reason"] for r in rejected)),
                selected=len(selected), by_symbol=stats_for("symbol", str), by_session=stats_for("session", str),
                by_direction=stats_for("side", str), monthly=monthly, daily=daily,
                five_minute_block_95pct=block_uncertainty(dates, selected), calendar_deliveries=None,
                events=events, selected_ids=[e["identity"] for e in selected], rejected=rejected)


def gold_comparison(panel, setup, candidate):
    original = read_gz(OUT / f"events-{panel.period}.json.gz")
    events = [e for e in original["events"] if e["symbol"] == "XAUUSD"]
    funnel = Counter(source_confirmed=len(events))
    if candidate == GOLD_FILTER:
        kept = []
        for e in events:
            if e["rule"] != "pullback":
                tf, watch = e["timeframe"], e["watch"]
                bounds = setup.levels("XAUUSD", tf).loc[watch]
                if bounds.isna().any():
                    funnel["unavailable_prior_session"] += 1
                    continue
                bar = panel.bars("XAUUSD", tf).loc[watch]
                mid = (bar.close + bar.ask_close) / 2
                outside = mid < bounds.lower if e["side"] == 1 else mid > bounds.upper
                if not outside:
                    funnel["inside_or_opposite_side"] += 1
                    continue
            kept.append(e)
        events = kept
    if panel.period == "transfer":
        tape = read_gz(OUT / "ticks-transfer.json.gz")["outcomes"]
        for e in events:
            e["outcomes"] = {key: tape[e["identity"]][key] for key, _, _ in SCENARIOS}
    return events, dict(funnel)


def worker():
    replay = setup = None
    for line in sys.stdin:
        packet = json.loads(line)
        if replay is None:
            panel = Panel(packet["period"])
            replay, setup = Replay(panel), SessionEntries(panel)
        c = packet["candidate"]
        if c in (GOLD_CONTROL, GOLD_FILTER):
            events, funnel = gold_comparison(panel, setup, c)
        else:
            parents, funnel = setup.entries(c["scope"], c["rule"])
            events = []
            for parent in parents:
                e = dict(parent)
                if c["control"]:
                    e.update(side=-e["side"], entry=e["opposite_entry"])
                e["identity"] = f"session-v1:{fingerprint(c)[:12]}:{e['symbol']}:{e['side']}:{e['at']}"
                e["outcomes"] = {key: replay.trade(e, c, delay, stressed, detailed=True) for key, delay, stressed in SCENARIOS}
                events.append(e)
        selected, rejected = select_events(events)
        print(json.dumps(summarize(events, selected, rejected, funnel, panel.daily), allow_nan=False), flush=True)


def transfer_candidates(receipt):
    trials = receipt["trials"]
    retained = []
    control = next(t["result"] for t in trials if t["candidate"] == GOLD_CONTROL)
    for t in trials:
        c, r = t["candidate"], t["result"]
        if c in (GOLD_CONTROL, GOLD_FILTER) or c.get("control"):
            continue
        if (r["completed"] >= 30 and (r["profit_factor"] or 0) >= 1.2
                and all(m["net_r"] > 0 for m in r["monthly"].values())
                and all(r["scenarios"][k]["net_r"] > 0 for k in ("5_stress", "15_stress"))):
            retained.append(c)
    filt = next(t["result"] for t in trials if t["candidate"] == GOLD_FILTER)
    if (filt["completed"] >= 30 and filt["net_r"] > control["net_r"]
            and (filt["profit_factor"] or 0) > (control["profit_factor"] or 0)
            and filt["scenarios"]["15_stress"]["net_r"] > control["scenarios"]["15_stress"]["net_r"]):
        retained.extend([GOLD_FILTER, GOLD_CONTROL])
    return retained


def run(period):
    months, start, end = PERIODS[period]
    bounds = [month_bounds(months[0])[0], month_bounds(months[-1])[1]]
    for market in ("fx", "gold"):
        claim_usage(CACHE, market, *bounds, "development", "Mission-C")
    manifest = json.loads((OUT / "data-manifest.json").read_text())["inputs"]
    inputs = {}
    for r in manifest:
        if r["month"] not in months:
            continue
        name = f"{r['symbol']}-{r['month']}"
        local = json.loads((CACHE / "quotes" / f"{name}.json").read_text())
        for field in ("symbol", "month", "archive_sha256", "rows_sha256"):
            if local[field] != r[field]:
                raise ValueError(f"Source changed for {name}: {field}")
        inputs[name] = [r["archive_sha256"], r["rows_sha256"]]
    if len(inputs) != len(months) * len(SYMBOLS):
        raise ValueError("Incomplete input manifest")
    inputs["frozen_events"] = checksum(OUT / f"events-{period}.json.gz")
    if period == "transfer":
        inputs["ordered_frozen_outcomes"] = checksum(OUT / "ticks-transfer.json.gz")
    deps = [HERE / n for n in ("session_value.py", "session_study.py", "portfolio.py", "score.py")]
    deps.append(REPORT / "SESSION-PROTOCOL.md")
    context = dict(adapter="mission-c-session-value-v1", stage=3, market="fx", development_utc=bounds,
                   code={**code_pins(), **{str(p.resolve().relative_to(Path.cwd())): checksum(p) for p in deps}},
                   data=inputs, scoring=[start, end], period=period,
                   runtimes=dict(python=platform.python_version(), numpy=np.__version__, pandas=pd.__version__))
    candidates = declarations() + [GOLD_CONTROL, GOLD_FILTER] if period == "discovery" else transfer_candidates(
        read_gz(REPORT / "session-discovery.json.gz"))
    if not candidates:
        raise SystemExit("No discovery survivors for transfer")
    plan = dict(adapter=context["adapter"], mechanisms=sorted({c["rule"] for c in candidates}),
                candidates=candidates, development_utc=bounds,
                screen_gates=dict(min_completed=30, expectancy_above_r=0, min_pf=1.20))
    result = screen_prepared(plan, CACHE, context, {"period": period}, ["python", "scripts/research/commercial-c/session_study.py", "worker"])
    receipt = dict(plan=result["plan"], context=context, trials=[json.loads((CACHE / "runs" / (r["trial"] + ".json")).read_text())
                                                               for r in result["results"]])
    compressed(REPORT / f"session-{period}.json.gz", receipt)
    summary = [dict(candidate=t["candidate"], trial=t["trial"], **{k: v for k, v in t["result"].items()
                    if k not in ("events", "selected_ids", "rejected", "daily")}) for t in receipt["trials"]]
    atomic_json(REPORT / f"session-{period}-summary.json", summary)
    for t in summary:
        print(t["candidate"], t["completed"], t["wins"], t["profit_factor"], t["net_r"], t["scenarios"]["15_stress"]["net_r"])
    if period == "discovery":
        print("Advance:", transfer_candidates(receipt))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=("worker", "discovery", "transfer"))
    args = parser.parse_args()
    if args.phase == "worker":
        worker()
    else:
        run(args.phase)
