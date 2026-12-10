"""Replicate a predeclared FX auction-clock test from announced deadlines and dealer quotes."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import platform
import sys

import numpy as np
import pandas as pd

from market import Panel, PERIODS
from paper import Replay
from portfolio import select_events
from quotes import CACHE, HERE, OUT, atomic_json, checksum, month_bounds
from session_study import REPORT, SCENARIOS, summarize
from study import code_pins, compressed, screen_prepared
from treasury_schedule import schedule

PAIRS = ("EURUSD", "GBPUSD", "USDJPY", "USDCHF", "USDCAD")
ARMS = ("reversal", "continuation", "shifted_clock")


def auction_events(panel, announcements, arm):
    times = defaultdict(list)
    for a in announcements:
        if a["disposition"] == "verified":
            times[a["minute"]].append(a["cusip"])
    mid = {}
    atr = {}
    five = {}
    for symbol in PAIRS:
        five[symbol] = panel.bars(symbol, 5)
        mid[symbol] = (five[symbol].close + five[symbol].ask_close) / 2
        quarter = panel.features(symbol, 15)
        atr[symbol] = quarter.atr.where(quarter.close.rolling(13).count() == 13)
    counts, events, log = Counter(), [], []
    for original, cusips in sorted(times.items()):
        at = original + (60 if arm == "shifted_clock" else 0)
        if not panel.start <= at < panel.end:
            continue
        record = dict(deadline=original, watch=at, cusips=sorted(cusips), symbols={})
        log.append(record)
        if at % 15 or at + 5 >= panel.end or (arm == "shifted_clock" and at in times):
            record["disposition"] = "unaligned_or_overlapping"
            counts[record["disposition"]] += 1
            continue
        changes = {}
        for symbol in PAIRS:
            series = mid[symbol].loc[at-30:at]
            if len(series) == 7 and series.notna().all():
                changes[symbol] = series.iloc[-1] - series.iloc[0]
        if len(changes) != len(PAIRS):
            record["disposition"] = "incomplete_basket"
            counts["incomplete_basket"] += 1
            continue
        record["disposition"] = "basket_observed"
        usd_side = {s: np.sign(move) * (1 if s.startswith("USD") else -1) for s, move in changes.items()}
        for symbol, move in changes.items():
            unit = atr[symbol].loc[at]
            direction = int(np.sign(move))
            agreement = sum(v == usd_side[symbol] for s, v in usd_side.items() if s != symbol)
            reason = "no_watch"
            if np.isfinite(unit) and unit > 0 and abs(move) >= .60 * unit and agreement >= 3:
                counts["watch"] += 1
                bar = five[symbol].loc[at+5]
                close = mid[symbol].loc[at]
                retrace = (close - mid[symbol].loc[at+5]) / move
                extreme = bar.ask_high if direction == 1 else bar.low
                if not np.isfinite(retrace):
                    reason = "missing_confirmation"
                elif direction * (extreme - close) >= unit:
                    reason = "invalidated"
                elif not .10 <= retrace <= .75:
                    reason = "expired_confirmation"
                else:
                    reason = "confirmed"
                    side = direction if arm == "continuation" else -direction
                    displacement = abs(move) / unit
                    day = pd.Timestamp((at+5)*60, unit="s", tz="UTC").tz_convert("Africa/Nairobi").strftime("%Y-%m-%d")
                    events.append(dict(identity=f"treasury:{arm}:{symbol}:{side}:{at+5}", symbol=symbol, day=day,
                        session="New York", watch=at, at=at+5, side=side, risk=unit*1.5,
                        entry=bar.ask_close if side == 1 else bar.close, score=agreement+displacement/(1+displacement),
                        agreeing_peers=int(agreement), move_atr=displacement, retraced_fraction=retrace, cusips=sorted(cusips)))
            counts[reason] += 1
            record["symbols"][symbol] = reason
    return events, dict(counts), log


def worker():
    replay = None
    for line in sys.stdin:
        packet = json.loads(line)
        if replay is None:
            panel = Panel(packet["period"], symbols=PAIRS)
            replay = Replay(panel)
            source = json.loads((REPORT / f"treasury-{panel.period}-inputs.json").read_text())
        c = packet["candidate"]
        events, funnel, auctions = auction_events(panel, source["announcements"], c["rule"])
        for e in events:
            e["outcomes"] = {key: replay.trade(e, c, delay, stress, True) for key, delay, stress in SCENARIOS}
        selected, rejected = select_events(events)
        result = summarize(events, selected, rejected, funnel, panel.daily)
        result["auctions"] = auctions
        print(json.dumps(result, allow_nan=False), flush=True)


def advances(summary):
    main = next(r for r in summary if r["candidate"]["rule"] == "reversal")
    return (main["completed"] >= 30 and (main["profit_factor"] or 0) >= 1.20 and
            all(m["net_r"] > 0 for m in main["monthly"].values()) and
            all(main["scenarios"][k]["net_r"] > 0 for k in ("5_stress", "15_stress")) and
            all(main["net_r"] > r["net_r"] for r in summary if r is not main))


def run(period):
    if period == "transfer" and not advances(json.loads((REPORT / "treasury-discovery-summary.json").read_text())):
        raise ValueError("Primary did not meet the transfer gate")
    schedule(period)
    months, start, end = PERIODS[period]
    pins = {}
    for row in json.loads((OUT / "data-manifest.json").read_text())["inputs"]:
        m, s = row["month"], row["symbol"]
        if m not in months or s not in PAIRS:
            continue
        local = json.loads((CACHE / "quotes" / f"{s}-{m}.json").read_text())
        if any(local[k] != row[k] for k in ("archive_sha256", "rows_sha256")):
            raise ValueError("Dealer quotes changed")
        pins[f"{s}-{m}"] = [row["archive_sha256"], row["rows_sha256"]]
    if len(pins) != len(months) * len(PAIRS):
        raise ValueError("Incomplete dealer manifest")
    pins["auctions"] = checksum(REPORT / f"treasury-{period}-inputs.json")
    deps = [HERE / n for n in ("treasury_study.py", "treasury_schedule.py", "session_study.py", "portfolio.py", "score.py")]
    deps.append(REPORT / "TREASURY-PROTOCOL.md")
    bounds = [month_bounds(months[0])[0], month_bounds(months[-1])[1]]
    context = dict(adapter="mission-c-treasury-deadline-v1", stage=3, market="fx", development_utc=bounds,
                   code={**code_pins(), **{str(p.resolve().relative_to(Path.cwd())): checksum(p) for p in deps}},
                   data=pins, scoring=[start, end], period=period,
                   runtimes=dict(python=platform.python_version(), numpy=np.__version__, pandas=pd.__version__))
    arms = [dict(rule=rule, target=1., hold=120) for rule in ARMS]
    plan = dict(adapter=context["adapter"], mechanisms=list(ARMS), candidates=arms, development_utc=bounds,
                screen_gates=dict(min_completed=30, expectancy_above_r=0, min_pf=1.20))
    runs = screen_prepared(plan, CACHE, context, {"period": period}, [sys.executable, str(HERE / "treasury_study.py"), "worker"])
    trials = [json.loads((CACHE / "runs" / (r["trial"]+".json")).read_text()) for r in runs["results"]]
    compressed(REPORT / f"treasury-{period}.json.gz", dict(context=context, plan=runs["plan"], trials=trials))
    summary = [dict(candidate=t["candidate"], trial=t["trial"], **{k:v for k,v in t["result"].items()
                   if k not in ("events","rejected","selected_ids","auctions","daily")}) for t in trials]
    atomic_json(REPORT / f"treasury-{period}-summary.json", summary)
    for s in summary:
        print(s["candidate"]["rule"], s["funnel"], s["wins"], s["completed"], s["profit_factor"], s["net_r"], s["scenarios"]["15_stress"]["net_r"])
    print("Transfer gate", advances(summary))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=("worker", "discovery", "transfer"))
    phase = parser.parse_args().phase
    if phase == "worker":
        worker()
    else:
        run(phase)
