"""Replay stressed aggregate stop budgets and reconcile disputed daily-loss hours."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
import multiprocessing
from pathlib import Path
import sys

from paths import OUT, PARENT, ROOT, STORE
from evaluation_replay import (Arm, HOUR, RoutedAccount, STRESSES, SYMBOL_UNIVERSE, archive, context, curve,
                               digest, fills, identity, market, packed, read_json, starts, stressed_signals)
from data import atomic_json, checksum, claim_usage, iso
from evaluation import lineup
from transfer import NAME, shock
from crypto_prop_v2_intrabar import market_day
import crypto_prop_v2_intrabar as intrabar
sys.path.insert(0, str(ROOT/"scripts/execution"))
from crypto_prop_stop_budget import available_units

DAY = 24*HOUR
SHARED = None
FLAGS = (("2025-02-25", "2025-03-02", 16), ("2025-12-12", "2026-03-23", 17))


class BudgetAccount(RoutedAccount):
    def __init__(self, *args, allocation, minutes=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.allocation = allocation
        self.caps = []
        self.minutes = minutes or {}

    def finalize_entry_risk(self, fraction, equity, signal, quotes):
        if not self.allocation or self.stage == "FUNDED":
            return super().finalize_entry_risk(fraction, equity, signal, quotes)
        _, fill, stop = self.entry_prices(signal, quotes)
        if stop <= 0 or signal.side*(fill-stop) <= 0:
            return 0.
        inventory = [(p.signal.side, p.quantity, self.tape.mark[s][self.at]["o"], p.stop)
                     for s, p in self.positions.items()]
        units = available_units(equity, 25000., self.day_open, inventory, signal.side, fill, stop, self.allocation)
        exit_at_stop = stop*(1-signal.side*fills.SLIP)
        unit_risk = signal.side*(fill-exit_at_stop)+fills.TAKER*(fill+exit_at_stop)
        cap = min(fraction, units*unit_risk/equity)
        if cap < fraction-1e-10:
            self.caps.append([self.at, signal.symbol, self.stage, fraction, cap, len(inventory)])
        return super().finalize_entry_risk(cap, equity, signal, quotes)


def one(tape, raw, offers, trail, profile, specs, start, end, stress, allocation, minutes=None):
    a = BudgetAccount(tape, offers, trail, start, end, "PHASE_1", profile=profile, raw=raw, sleeves=specs,
                      stress=stress, arm=Arm("guarded-two-slot", mode="reference", guarded=True, pause_fix=False),
                      route="loss_room", allocation=allocation, minutes=minutes)
    for t in range(start, end, HOUR):
        a.step(t)
        if a.failure or a.stage == "FUNDED":
            break
    return dict(start=start, end=t+HOUR, phases=a.phases, failure=a.failure,
                failure_at=getattr(a, "failure_at", None), entries=a.entries, trades=a.trades,
                guard_events=a.guard_events, balance=a.balance, day_open=a.day_open, caps=a.caps,
                synchronized_dd_pct=100*a.synced_dd, min_equity=a.min_equity, rejections=dict(a.blocked))


def scenario(job):
    window, tape, raw, offers, trail, profile, specs, monthly, rotating, end, ident = SHARED
    cost, fraction = job
    path = OUT/f"budget-{window}-{int(fraction*100)}-{cost}.json.gz"
    key = digest(dict(context=ident, cost=cost, allocation=fraction, monthly=monthly, rotating=rotating))
    if path.exists() and read_json(path)["id"] == key:
        return
    stress = STRESSES[cost]
    submitted = stressed_signals(offers, stress)
    originals = stressed_signals(raw, {"delay_entry": stress.get("delay_entry", 0)})
    previous = fills.TAKER, fills.SLIP
    try:
        fills.TAKER *= stress.get("commission", 1.)
        fills.SLIP *= stress.get("slippage", 1.)
        cases = {t: one(tape, originals, submitted, trail, profile, specs, t, end, stress, fraction)
                 for t in sorted(set(monthly+rotating))}
    finally:
        fills.TAKER, fills.SLIP = previous
    results = {k: curve([cases[t] for t in dates], end) for k, dates in (("monthly", monthly), ("rotating", rotating))}
    packed(path, dict(id=key, identity=ident, allocation=fraction, stress=stress, scores=results, cases=list(cases.values())))
    score = results["rotating"]
    print(window, fraction, cost, score["full"], score["curve"][30], score["total"], score["failures"], flush=True)


def minutes_for_day(day):
    midnight = archive.epoch(day)
    claim_usage(STORE, "crypto", iso(midnight*1000), iso((midnight+DAY)*1000), "development", "evaluation-flag-audit")
    intrabar.OUT = STORE/"flag-audit"
    series, sources = {}, []
    keys = ("o", "h", "l", "c")
    for s in SYMBOL_UNIVERSE:
        trade, first = market_day(s, "klines", day)
        mark, second = market_day(s, "markPriceKlines", day)
        sources.extend((first, second))
        series[s] = {t: (dict(zip(keys, trade[t])), dict(zip(keys, mark[t]))) for t in trade}
    return series, sources


def run(window, audit):
    tape, (start, _, end), source = market(window)
    raw, offers, trail, profile = context(tape, start, end)
    specs, streams = shock(tape, start, end)
    raw, offers = lineup(raw, offers, streams, (NAME,), "add")
    ident = identity([Path(__file__), OUT/"HEADROOM.md", ROOT/"scripts/execution/crypto_prop_stop_budget.py"])
    ident.update(perpetual_inputs=source)
    if audit:
        if window != "benchmark":
            raise ValueError("The specified loss flags are both on the benchmark")
        records = []
        for first, day, hour in FLAGS:
            purchase, midnight = archive.epoch(first), archive.epoch(day)
            until = midnight + hour*HOUR
            minute, sources = minutes_for_day(day)
            results = {}
            for name, m in (("hourly", {}), ("minute_guard", minute)):
                case = one(tape, raw, offers, trail, profile, specs, purchase, until, {}, None, m)
                results[name] = dict(failure=case["failure"], failure_at=case["failure_at"],
                                     balance=case["balance"], day_open=case["day_open"], phases=case["phases"],
                                     guard_events=[g for g in case["guard_events"] if g["at"] >= midnight],
                                     first_hour_entries=[e for e in case["entries"] if midnight <= e["at"] < midnight+HOUR],
                                     first_hour_exits=[t for t in case["trades"] if midnight <= t["closed"] <= midnight+HOUR])
            if results["hourly"]["failure"] != "DAILY_LOSS" or results["hourly"]["failure_at"] != until:
                raise ValueError("Original loss flag failed to reproduce")
            records.append(dict(start=purchase, day=day, through=until, sources=sources, results=results))
        atomic_json(OUT/"minute-loss-audit.json", dict(identity=ident, records=records))
        return
    monthly = starts(window, start, end)
    rotating = list(range(start, end-90*DAY+1, 5*DAY))
    global SHARED
    SHARED = (window, tape, raw, offers, trail, profile, specs, monthly, rotating, end, ident)
    with ProcessPoolExecutor(2, mp_context=multiprocessing.get_context("fork")) as pool:
        list(pool.map(scenario, [(c, f) for c in ("base", "combined") for f in (1., .5)]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", choices=("benchmark", "prior"), required=True)
    parser.add_argument("--audit-minutes", action="store_true")
    args = parser.parse_args()
    run(args.window, args.audit_minutes)
