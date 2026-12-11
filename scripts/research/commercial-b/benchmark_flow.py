"""Spot reversal after signed sell pressure during the US Bitcoin ETF valuation window."""
import argparse
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd

from acquire import HERE, checksum, read_json
from dated_basis import candles
from panel import DAY, FIVE, HOUR, stamp
from profit_first import book, realized_risk
from reopening import instant, months
from run import write_gz
from strategies import Offer
from subscriber import local_day, result_stats, trade


STAGES = {"development": ("2024-01-11", "2025-01-01"), "transfer": ("2025-01-01", "2026-10-01")}
WINDOWS = {"valuation": 16, "earlier_control": 14}
# Full Nasdaq trading sessions only. Include the January 9, 2025 national day of mourning.
CLOSED_OR_SHORT = set("""
2024-01-15 2024-02-19 2024-03-29 2024-05-27 2024-06-19 2024-07-03 2024-07-04 2024-09-02
2024-11-28 2024-11-29 2024-12-24 2024-12-25
2025-01-01 2025-01-09 2025-01-20 2025-02-17 2025-04-18 2025-05-26 2025-06-19 2025-07-03
2025-07-04 2025-09-01 2025-11-27 2025-11-28 2025-12-24 2025-12-25
2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19 2026-07-03 2026-09-07
""".split())


def session_days(first, last):
    return [t.date() for t in pd.date_range(first, last, freq="B", inclusive="left")
            if t.date().isoformat() not in CLOSED_OR_SHORT]


def examine(bars):
    """Use twelve completed five-minute bars and one completed recovery bar."""
    if bars.shape != (13, 6) or not np.isfinite(bars).all() or (bars[:, 4] <= 0).any():
        return "missing_observation", None
    window, recovery = bars[:12], bars[12]
    opened, last = window[0, 0], window[-1, 3]
    turnover = window[:, 4].sum()
    sell_share = 1 - window[:, 5].sum() / turnover
    if turnover < 1_000_000 or recovery[4] < 100_000:
        return "low_trailing_turnover", None
    if last > .99 * opened or sell_share < .55:
        return "no_sell_imbalance", None
    entry = recovery[3]
    if entry <= last:
        return "no_recovery", None
    risk = max(entry - min(window[:, 2].min(), recovery[2]), .005 * entry)
    if opened - entry < risk or entry - risk <= 0:
        return "insufficient_reward", None
    return "setup", dict(entry=float(entry), risk=float(risk), target=float(opened),
                         sell_share=float(sell_share), window_turnover=float(turnover),
                         recovery_turnover=float(recovery[4]), window_return=float(last/opened-1))


def load_spot(store, stage, first, last):
    source = read_json(HERE / f"dated-{stage}-inputs.json")
    rows = [r for r in source["objects"] if r["kind"] == "spot5m" and r["symbol"] == "BTCUSDT"
            and first[:7] <= r["month"] <= (date.fromisoformat(last)-timedelta(days=1)).isoformat()[:7]
            and r["status"] == "verified"]
    index = np.arange(stamp(first), stamp(last), FIVE)
    frame = pd.concat([candles(store, r, spot_aggressor=True) for r in rows]).sort_index().reindex(index)
    frame = frame.where(frame.quote_volume > 0)
    return frame.to_numpy(), [r["sha256"] for r in rows]


def run(store, stage):
    if stage == "transfer" and not book("benchmark-development.json.gz")["advance"]:
        raise ValueError("Valuation window did not earn a later screen")
    first, last = STAGES[stage]
    start, end = stamp(first), stamp(last)
    data, pins = load_spot(store, stage, first, last)
    tape = SimpleNamespace(start=start, native={"BTC": data[:, :4]}, funding={"BTC": np.zeros(len(data))})
    scopes = {name: dict(counts=Counter(), entries=[]) for name in WINDOWS}
    sessions = session_days(first, last)
    for day in sessions:
        observations = {}
        for name, hour in WINDOWS.items():
            close = instant(day, hour, 0)
            offset = (close - start) // FIVE
            status, setup = examine(data[offset-12:offset+1])
            observations[name] = (close + FIVE, status, setup)
        if any(s == "missing_observation" for _, s, _ in observations.values()):
            for scope in scopes.values():
                scope["counts"]["missing_matched_observation"] += 1
            continue
        for name, (at, status, setup) in observations.items():
            scope = scopes[name]
            scope["counts"][status] += 1
            if setup is None:
                continue
            entry, risk, target = setup["entry"], setup["risk"], setup["target"]
            offer = Offer(at, "BTC", 1, entry, risk, 0., "valuation_flow", name, at)
            cfg = dict(width=1., target=(target-entry)/risk, hours=6)
            arrivals = {str(lag): trade(tape, offer, cfg, lag, end) for lag in (0, 5, 15)}
            scope["entries"].append(dict(**setup, day=day.isoformat(), at=at, stop=entry-risk,
                 entry_min=entry-.35*risk, entry_max=entry+.35*risk, deadline=at+6*HOUR, arrivals=arrivals))
    for scope in scopes.values():
        scope["arms"] = {}
        for lag in (0, 5, 15):
            for cost in (15, 25):
                monthly = months(date.fromisoformat(first), date.fromisoformat(last))
                values = []
                for row in scope["entries"]:
                    fill = row["arrivals"][str(lag)]
                    if "gross_r" not in fill:
                        continue
                    net = fill["gross_r"]-cost/10000*fill["side_notional_r"]
                    values.append((fill["until"], net))
                    month = local_day(fill["until"])[:7]
                    monthly[month] = monthly.get(month, 0.)+net
                net = [v for _, v in sorted(values)]
                scope["arms"][f"{lag}m/{cost}bps"] = dict(**result_stats(net), **realized_risk(net), monthly_r=monthly,
                     closed_per_day=len(net)*DAY/(end-start), statuses=dict(Counter(e["arrivals"][str(lag)]["status"]
                                                                                    for e in scope["entries"])))
    main, control = (scopes[key]["arms"]["15m/25bps"] for key in WINDOWS)
    delta = (main["net_r"]-control["net_r"])/len(sessions)
    advance = (main["profit_factor"] or 0) >= 1.5 and main["expectancy_r"] > 0 and delta > 0
    sources = {f"dated-{stage}-inputs.json": checksum(HERE/f"dated-{stage}-inputs.json"),
               "BENCHMARK.md": checksum(HERE/"BENCHMARK.md"), "benchmark_flow.py": checksum(Path(__file__))}
    write_gz(HERE/f"benchmark-{stage}.json.gz", dict(sources=sources, spot_archives=pins, windows=scopes,
             full_sessions=len(sessions), valuation_minus_control_r_per_session=delta,
             advance=advance, provider_delivered=None))
    for name, scope in scopes.items():
        summary = scope["arms"]["15m/25bps"]
        print(stage, name, scope["counts"], {k:summary[k] for k in ("completed","wins","net_r","profit_factor","expectancy_r")})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=STAGES)
    parser.add_argument("--store", type=Path, required=True)
    args = parser.parse_args()
    run(args.store.resolve(), args.stage)
