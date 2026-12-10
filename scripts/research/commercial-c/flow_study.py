"""Test venue-specific aggressor flow against subsequent, independently executable dealer quotes."""
import argparse
from collections import Counter
from functools import lru_cache
import json
from pathlib import Path
import platform
import sys

import numpy as np
import pandas as pd

from market import Panel, PERIODS
from paper import Replay
from portfolio import select_events
from quotes import CACHE, OUT, HERE, atomic_json, checksum, claim_usage, month_bounds
from session_study import GOLD_CONTROL, REPORT, SCENARIOS, read_gz, summarize
from session_value import session_names
from spot_flow import MARKETS, flow_bars
from study import code_pins, compressed, fingerprint, screen_prepared

VENUE = {"gold": "PAXGUSDT", "fx": "EURUSDT"}
GOLD_TURN = dict(scope="gold", rule="gold_flow_turn")


def flow_watch(bars, side, use_flow):
    qualified = ((bars.turnover > 0) & (bars.turnover >= bars.prior_median) & (side * bars.change > 0))
    if use_flow:
        qualified &= side * bars.imbalance >= .35
    observed = bars.turnover.notna() & bars.prior_median.notna()
    return qualified & ~qualified.shift(fill_value=False) & observed.shift(fill_value=False)


class FlowEntries:
    def __init__(self, panel):
        self.panel = panel

    @lru_cache(maxsize=None)
    def entries(self, scope, use_flow):
        panel = self.panel
        venue = VENUE[scope]
        flows = flow_bars(venue, panel.period, 15)
        states, events = Counter(), []
        for symbol in MARKETS[venue]:
            watch = panel.features(symbol, 15)
            confirm = panel.features(symbol, 5)
            flow = flows.reindex(watch.index)
            names = session_names(watch.index)
            later = session_names(watch.index + 5)
            consecutive = watch.close.rolling(25).count().eq(25)
            eligible = watch.day.isin(panel.daily) & (watch.index >= panel.start) & (watch.index < panel.end) & (names != "")
            states["unobserved_venue_buckets"] += int((eligible & flow.turnover.isna()).sum())
            for side in (1, -1):
                for i in np.flatnonzero(eligible & flow_watch(flow, side, use_flow)):
                    states["venue_watch"] += 1
                    if not consecutive.iat[i] or not watch.atr.iat[i] > 0:
                        states["dealer_watch_unavailable"] += 1
                        continue
                    at = int(watch.index[i])
                    if at + 5 >= panel.end or at + 5 not in confirm.index or pd.isna(confirm.at[at + 5, "close"]):
                        states["missing_confirmation"] += 1
                        continue
                    b = confirm.loc[at + 5]
                    if names[i] != later[i] or watch.day.iat[i] != b.day:
                        states["expired_session"] += 1
                        continue
                    atr = watch.atr.iat[i]
                    mid = (watch.close.iat[i] + watch.ask_close.iat[i]) / 2
                    if side * ((b.low if side == 1 else b.ask_high) - mid) <= -atr:
                        states["invalidated"] += 1
                        continue
                    if not 0 < side * (b.close - watch.close.iat[i]) <= .5 * atr:
                        states["expired_confirmation"] += 1
                        continue
                    events.append(dict(symbol=symbol, watch=at, at=at + 5, side=side, day=b.day,
                                       session=names[i], venue=venue, flow=flow.imbalance.iat[i],
                                       volume=flow.turnover.iat[i], entry=b.ask_close if side == 1 else b.close,
                                       opposite_entry=b.close if side == 1 else b.ask_close, risk=atr,
                                       score=min(b.activity, 3) - 4 * b.spread / atr))
                    states["confirmed"] += 1
        return events, dict(states)


def gold_events(period, filtered):
    ledger = read_gz(OUT / f"events-{period}.json.gz")
    events, states = [], Counter()
    flow = flow_bars("PAXGUSDT", period, 5).imbalance if filtered else None
    ticks = read_gz(OUT / "ticks-transfer.json.gz")["outcomes"] if period == "transfer" else None
    for e in ledger["events"]:
        if e["symbol"] != "XAUUSD":
            continue
        states["source_confirmed"] += 1
        if filtered and e["rule"] != "pullback":
            previous, current = flow.reindex([e["at"] - 5, e["at"]])
            if not np.isfinite(previous + current):
                states["missing_or_empty_venue"] += 1
                continue
            if e["side"] * (current - previous) <= 0:
                states["flow_not_improving"] += 1
                continue
        if ticks is not None:
            e["outcomes"] = {key: ticks[e["identity"]][key] for key, _, _ in SCENARIOS}
        events.append(e)
    return events, dict(states)


def worker():
    replay = None
    for line in sys.stdin:
        packet = json.loads(line)
        period, c = packet["period"], packet["candidate"]
        if replay is None:
            panel = Panel(period)
            replay, engine = Replay(panel), FlowEntries(panel)
        if c in (GOLD_CONTROL, GOLD_TURN):
            events, funnel = gold_events(period, c == GOLD_TURN)
        else:
            parents, funnel = engine.entries(c["scope"], c["rule"] != "price_only")
            events = []
            for parent in parents:
                e = dict(parent)
                if c["rule"] == "opposite_flow":
                    e.update(side=-e["side"], entry=e["opposite_entry"])
                e["identity"] = f"exchange-flow-v1:{fingerprint(c)[:12]}:{e['symbol']}:{e['side']}:{e['at']}"
                e["outcomes"] = {key: replay.trade(e, c, delay, stress, True) for key, delay, stress in SCENARIOS}
                events.append(e)
        selected, rejected = select_events(events)
        print(json.dumps(summarize(events, selected, rejected, funnel, panel.daily), allow_nan=False), flush=True)


def candidates(scope, period):
    price_arms = [dict(scope=scope, rule=k, target=1., hold=120) for k in ("follow_flow", "opposite_flow", "price_only")]
    gold_arms = [GOLD_CONTROL, GOLD_TURN] if scope == "gold" else []
    if period == "discovery":
        return price_arms + gold_arms
    prior = json.loads((REPORT / f"flow-{scope}-discovery-summary.json").read_text())
    rows = {r["candidate"]["rule"]: r for r in prior}
    r = rows["follow_flow"]
    keep = price_arms if (r["completed"] >= 30 and (r["profit_factor"] or 0) >= 1.2 and
                          all(m["net_r"] > 0 for m in r["monthly"].values()) and
                          all(r["scenarios"][k]["net_r"] > 0 for k in ("5_stress", "15_stress"))) else []
    if gold_arms:
        base, filt = rows["three_gold"], rows["gold_flow_turn"]
        if (filt["completed"] >= 30 and filt["net_r"] > base["net_r"]
                and (filt["profit_factor"] or 0) > (base["profit_factor"] or 0)
                and filt["scenarios"]["15_stress"]["net_r"] > base["scenarios"]["15_stress"]["net_r"]):
            keep.extend(gold_arms)
    return keep


def run(scope, period):
    months, start, end = PERIODS[period]
    bounds = [month_bounds(months[0])[0], month_bounds(months[-1])[1]]
    for market in ("fx", "gold", "crypto"):
        claim_usage(CACHE, market, *bounds, "development", "Mission-C")
    plan_rows = candidates(scope, period)
    if not plan_rows:
        raise SystemExit("No eligible transfer for " + scope)
    venue = VENUE[scope]
    manifest = json.loads((REPORT / f"spot-{period}-inputs.json").read_text())
    pins = {f"{venue}-{m}": manifest[f"{venue}-{m}"]["sha256"] for m in months}
    exness = json.loads((OUT / "data-manifest.json").read_text())["inputs"]
    for r in exness:
        if r["month"] in months:
            name = f"{r['symbol']}-{r['month']}"
            local = json.loads((CACHE / "quotes" / f"{name}.json").read_text())
            if any(r[k] != local[k] for k in ("symbol", "month", "archive_sha256", "rows_sha256")):
                raise ValueError("Modified Exness input " + name)
            pins[name] = [r["archive_sha256"], r["rows_sha256"]]
    if scope == "gold":
        pins["gold_events"] = checksum(OUT / f"events-{period}.json.gz")
        if period == "transfer":
            pins["gold_tick_outcomes"] = checksum(OUT / "ticks-transfer.json.gz")
    deps = [HERE / n for n in ("flow_study.py", "spot_flow.py", "session_study.py", "session_value.py", "portfolio.py", "score.py")]
    deps.append(REPORT / "FLOW-PROTOCOL.md")
    context = dict(adapter="mission-c-spot-taker-v1", stage=3, market=scope, development_utc=bounds,
                   code={**code_pins(), **{str(p.resolve().relative_to(Path.cwd())): checksum(p) for p in deps}},
                   data=pins, scoring=[start, end], period=period,
                   runtimes=dict(python=platform.python_version(), numpy=np.__version__, pandas=pd.__version__))
    plan = dict(adapter=context["adapter"], mechanisms=sorted({c["rule"] for c in plan_rows}),
                candidates=plan_rows, development_utc=bounds, screen_gates=dict(min_completed=30, expectancy_above_r=0, min_pf=1.20))
    run = screen_prepared(plan, CACHE, context, {"period": period}, ["python", "scripts/research/commercial-c/flow_study.py", "worker"])
    receipts = [json.loads((CACHE / "runs" / (r["trial"] + ".json")).read_text()) for r in run["results"]]
    prefix = f"flow-{scope}-{period}"
    compressed(REPORT / (prefix + ".json.gz"), dict(context=context, plan=run["plan"], trials=receipts))
    summary = [dict(trial=t["trial"], candidate=t["candidate"], **{k: v for k, v in t["result"].items()
                    if k not in ("events", "selected_ids", "rejected", "daily")}) for t in receipts]
    atomic_json(REPORT / (prefix + "-summary.json"), summary)
    for t in summary:
        print(t["candidate"]["rule"], t["completed"], t["wins"], t["profit_factor"], t["net_r"], t["scenarios"]["15_stress"]["net_r"])
    if period == "discovery":
        print("Advance:", candidates(scope, "transfer"))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("phase", choices=("worker", "discovery", "transfer"))
    p.add_argument("--scope", choices=VENUE, default="fx")
    args = p.parse_args()
    if args.phase == "worker":
        worker()
    else:
        run(args.scope, args.phase)
