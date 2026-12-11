"""Test lagged commodity-to-currency transmission with wider independent FX brackets."""
import argparse
from collections import Counter
import json
from pathlib import Path
import platform
import sys
from urllib.error import HTTPError

import numpy as np
import pandas as pd

from market import Panel, PERIODS, aggregate, load_minutes
from paper import Replay
from portfolio import select_events
from quotes import CACHE, HERE, OUT, atomic_json, checksum, claim_usage, month_bounds, prepare
from session_study import REPORT, SCENARIOS, summarize
from session_value import session_names
from study import code_pins, compressed, fingerprint, screen_prepared

TARGETS = {"XAUUSD": (("AUDUSD", 1), ("AUDJPY", 1)), "USOIL": (("USDCAD", -1),)}
PROTOCOL = REPORT / "COMMODITY-PROTOCOL.md"


def oil_inputs(period):
    months = PERIODS[period][0]
    path = REPORT / f"oil-{period}-inputs.json"
    old = json.loads(path.read_text()) if path.exists() else {}
    committed = {("USOIL", m): r for m, r in old.items() if "archive_sha256" in r}
    for m in months:
        claim_usage(CACHE, "all", *month_bounds(m), "development", "Mission-C")
        try:
            old[m] = prepare(("USOIL", m), {}, committed)
        except HTTPError as e:
            if e.code != 404 or ("USOIL", m) in committed:
                raise
            old[m] = dict(symbol="USOIL", month=m, url=e.url, http_status=e.code, disposition="source_unavailable")
        atomic_json(path, old)
    return old


def observed_mean(values, n):
    # Only adjacent observed bars contribute. Discard an estimate when its oldest input ages out.
    clean = values.dropna()
    mean = clean.rolling(n).mean().reindex(values.index).ffill()
    oldest = pd.Series(clean.index, index=clean.index).shift(n - 1).reindex(values.index).ffill()
    return mean.where(values.index - oldest < 7 * 1440)


def normalized_move(prices, observed=False):
    changes = np.log(prices).diff()
    squares = changes.pow(2)
    variance = observed_mean(squares, 24) if observed else squares.rolling(24).mean()
    scale = np.sqrt(3 * variance.shift(3))
    return (np.log(prices).diff(3) / scale.where(scale > 0)).where(prices.rolling(4).count().eq(4))


def events_for(panel, commodity, arm, observed_hours=False):
    if commodity == "XAUUSD":
        price = panel.bars(commodity, 60).close
    else:
        price = aggregate(load_minutes(commodity, panel.months), 60).close.reindex(panel.bars("EURUSD", 60).index)
    moves = normalized_move(price, observed_hours)
    eur = normalized_move(price / panel.bars("EURUSD", 60).close, observed_hours)
    names = session_names(price.index)
    later = session_names(price.index + 15)
    events, counts = [], Counter()
    for symbol, exposure in TARGETS[commodity]:
        h = panel.features(symbol, 60)
        m15 = panel.features(symbol, 15)
        target_atr = h.atr
        warm = h.close.rolling(25).count().eq(25)
        if observed_hours:
            previous = h.close.shift()
            tr = pd.concat([h.high - h.low, (h.high - previous).abs(), (h.low - previous).abs()], axis=1).max(axis=1)
            tr = tr.where(previous.notna() & h.close.notna())
            target_atr = observed_mean(tr, 12)
            warm = tr.notna() & target_atr.gt(0)
        for direction in (1, -1):
            primary = arm != "usd_only"
            high = direction * moves > 1.5
            observed = moves.notna()
            if primary:
                high &= direction * eur > 1.5
                observed &= eur.notna()
            first = high & ~high.shift(fill_value=False) & observed.shift(fill_value=False)
            valid = (price.index >= panel.start) & (price.index < panel.end) & (names != "") & h.day.isin(panel.daily)
            side = direction * exposure
            for i in np.flatnonzero(first & valid):
                counts["watch"] += 1
                watch = int(price.index[i])
                at = watch + 15
                if not warm.iat[i] or at >= panel.end or at not in m15.index or pd.isna(m15.at[at, "close"]):
                    counts["missing_data"] += 1
                    continue
                bar = m15.loc[at]
                if names[i] != later[i] or h.day.iat[i] != bar.day:
                    counts["expired_session"] += 1
                    continue
                atr = target_atr.iat[i]
                mid = (h.close.iat[i] + h.ask_close.iat[i]) / 2
                if side * ((bar.low if side == 1 else bar.ask_high) - mid) <= -atr:
                    counts["invalidated"] += 1
                    continue
                if not 0 < side * (bar.close - h.close.iat[i]) <= .5 * atr:
                    counts["expired_confirmation"] += 1
                    continue
                taken = -side if arm == "opposite" else side
                risk = 1.5 * atr
                version = "observed" if observed_hours else "v1"
                events.append(dict(identity=f"commodity-{version}:{commodity}:{arm}:{symbol}:{taken}:{at}",
                                   symbol=symbol, side=taken, watch=watch, at=at, day=bar.day, session=names[i],
                                   entry=bar.ask_close if taken == 1 else bar.close, risk=risk,
                                   score=min(bar.activity, 3) - 4 * bar.spread / risk,
                                   usd_move=moves.iat[i], eur_move=eur.iat[i] if pd.notna(eur.iat[i]) else None))
                counts["confirmed"] += 1
    return events, dict(counts)


def worker():
    replay = None
    for line in sys.stdin:
        packet = json.loads(line)
        if replay is None:
            panel = Panel(packet["period"])
            replay = Replay(panel)
        c = packet["candidate"]
        events, funnel = events_for(panel, c["source"], c["rule"], c.get("observed_hours", False))
        for e in events:
            e["outcomes"] = {key: replay.trade(e, c, delay, stress, True) for key, delay, stress in SCENARIOS}
        kept, rejected = select_events(events)
        print(json.dumps(summarize(events, kept, rejected, funnel, panel.daily), allow_nan=False), flush=True)


def advances(summary):
    primary = next(t for t in summary if t["candidate"]["rule"] == "dual_currency")
    return (primary["completed"] >= 30 and (primary["profit_factor"] or 0) >= 1.20 and
            all(v["net_r"] > 0 for v in primary["monthly"].values()) and
            all(primary["scenarios"][k]["net_r"] > 0 for k in ("5_stress", "15_stress")))


def run(period, symbol, observed_hours=False):
    months, start, end = PERIODS[period]
    bounds = [month_bounds(months[0])[0], month_bounds(months[-1])[1]]
    prefix = ("observed-" if observed_hours else "") + f"commodity-{symbol}"
    if period == "transfer" and not advances(json.loads((REPORT / f"{prefix}-discovery-summary.json").read_text())):
        raise SystemExit("No transfer survivor")
    for market in ("fx", "gold"):
        claim_usage(CACHE, market, *bounds, "development", "Mission-C")
    r = json.loads((OUT / "data-manifest.json").read_text())["inputs"]
    pins = {f"{x['symbol']}-{x['month']}": [x["archive_sha256"], x["rows_sha256"]] for x in r if x["month"] in months}
    if symbol == "USOIL":
        sources = oil_inputs(period)
        if any("archive_sha256" not in sources[m] for m in months):
            print("USOIL source unavailable in declared block")
            return
        pins.update({f"USOIL-{m}": [sources[m]["archive_sha256"], sources[m]["rows_sha256"]] for m in months})
    for name, expected in pins.items():
        local = json.loads((CACHE / "quotes" / (name + ".json")).read_text())
        if [local["archive_sha256"], local["rows_sha256"]] != expected:
            raise ValueError("Quote input mismatch: " + name)
    deps = [PROTOCOL, *[HERE / n for n in ("commodity_study.py", "session_study.py", "session_value.py", "score.py", "portfolio.py")]]
    if observed_hours:
        deps.append(REPORT / "OBSERVED-HOURS.md")
    context = dict(adapter="mission-c-commodity-fx-v1", stage=3, market="fx", development_utc=bounds,
                   code={**code_pins(), **{str(p.resolve().relative_to(Path.cwd())): checksum(p) for p in deps}},
                   data=pins, scoring=[start, end], period=period,
                   runtimes=dict(python=platform.python_version(), numpy=np.__version__, pandas=pd.__version__))
    arms = [dict(source=symbol, rule=arm, hold=360, target=1.) for arm in ("dual_currency", "usd_only", "opposite")]
    if observed_hours:
        for c in arms:
            c["observed_hours"] = True
    plan = dict(adapter=context["adapter"], mechanisms=[c["rule"] for c in arms], candidates=arms, development_utc=bounds,
                screen_gates=dict(min_completed=30, expectancy_above_r=0, min_pf=1.20))
    run = screen_prepared(plan, CACHE, context, {"period": period}, ["python", "scripts/research/commercial-c/commodity_study.py", "worker"])
    trials = [json.loads((CACHE / "runs" / (r["trial"] + ".json")).read_text()) for r in run["results"]]
    compressed(REPORT / f"{prefix}-{period}.json.gz", dict(context=context, plan=run["plan"], trials=trials))
    summary = [dict(candidate=t["candidate"], trial=t["trial"], **{k: v for k, v in t["result"].items()
                    if k not in ("events", "daily", "selected_ids", "rejected")}) for t in trials]
    atomic_json(REPORT / f"{prefix}-{period}-summary.json", summary)
    for t in summary:
        print(t["candidate"]["rule"], t["completed"], t["wins"], t["profit_factor"], t["net_r"], t["scenarios"]["15_stress"]["net_r"])
    print("Pass:", advances(summary))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("phase", choices=("worker", "discovery", "transfer"))
    p.add_argument("--source", choices=TARGETS, default="XAUUSD")
    p.add_argument("--observed-hours", action="store_true")
    args = p.parse_args()
    if args.phase == "worker":
        worker()
    else:
        run(args.phase, args.source, args.observed_hours)
