"""Reuse the pinned Cell 47 hourly account and its incurred trading costs."""
from dataclasses import asdict
from pathlib import Path
import platform

import numpy as np
import pandas as pd

from paths import OUT, PARENT, ROOT, STORE
from reference import (CAPITAL, CUT, FIRST, HOUR, SPLIT, SYMBOL_UNIVERSE, V2, Tape, archive,
                       checksum, claim_usage, digest, macro_filter, packed, pinned_inputs,
                       raw_lineup, read_json)
from data import iso
from accounts import Arm
from evaluation import STRESSES, curve
from transfer import RoutedAccount, ShockPanel
from crypto_prop_2step_signals import Signal
from crypto_prop_v2_refined import stressed_signals
import crypto_prop_2step_campaign as fills

WINDOWS = {
    "train": ("2024-10-01", "2025-01-01", "2025-07-01", "2026-01-01"),
    "internal": ("2025-10-01", "2026-01-01", "2026-05-01", "2026-11-01"),
    "prior": ("2023-10-01", "2024-01-01", "2024-05-01", "2024-10-01"),
    "benchmark": ("2024-10-01", "2025-01-01", "2026-01-01", "2026-11-01"),
}


def market(window):
    warm, start, middle, end = map(archive.epoch, WINDOWS[window])
    claim_usage(STORE, "crypto", iso(warm*1000), iso(end*1000), "development", "evaluation-followup")
    prior = window == "prior"
    manifest = PARENT / ("prior-2024-manifest.json" if prior else "inputs.json")
    sources = {r.get("url") or r["urls"][0]: r["sha256"] for r in read_json(manifest)["objects"]
               if warm <= pd.Timestamp(r["start"]).timestamp() < end}
    archive.OUT = STORE / ("prior-2024" if prior else "archives")
    archive.MONTHS = tuple(d.strftime("%Y-%m") for d in pd.date_range(
        WINDOWS[window][0], WINDOWS[window][-1], freq="MS", inclusive="left"))

    def local(path, url):
        if url not in sources or not path.is_file():
            raise ValueError(f"Missing registered local object for {url}")
        return path

    archive.retrieve_path = local
    data, used = archive.load_campaign(SYMBOL_UNIVERSE, variable_funding=True)
    if sorted((r["source"], r["sha256"]) for r in used) != sorted(sources.items()):
        raise ValueError("Market inputs differ from registered archive bytes")
    return Tape(data, SYMBOL_UNIVERSE), (start, middle, end), digest(sources)


def features(tape):
    symbols = sorted(tape.symbols)
    clock = np.array(sorted(tape.trade[symbols[0]]))
    def frame(values):
        return pd.DataFrame({s: [values(s, t) for t in clock] for s in symbols}, index=clock)
    prices = {name: frame(lambda s, t: tape.trade[s][t][field]) for name, field in
              (("open", "o"), ("high", "h"), ("low", "l"), ("close", "c"), ("volume", "v"))}
    prices["mark"] = frame(lambda s, t: tape.mark[s][t]["o"])
    prices["rate"] = frame(lambda s, t: tape.funding[s].get(t, (0, np.nan))[1])
    return ShockPanel(clock, symbols, prices)


def context(tape, start, end):
    raw, trail = raw_lineup(tape.trade, start, end)
    return raw, macro_filter(tape.trade, raw, SYMBOL_UNIVERSE), trail, pinned_inputs()[-1]


def stream(panel, spec, start, end):
    from collections import defaultdict
    groups = defaultdict(list)
    times, assets, sides, widths = panel.events(spec, start, end)
    for i, j, side, width in zip(times, assets, sides, widths, strict=True):
        groups[int(panel.clock[i])].append(Signal(panel.symbols[j], spec["id"], int(side), float(width), True))
    return groups


def starts(window, start, end):
    # The benchmark purchase schedule predates this experiment. Use exactly its dates.
    if window == "prior":
        return [archive.epoch(f"2024-{month:02}-01") for month in range(1, 10)]
    old = read_json(PARENT / "transfer/benchmark--eval-loss_room--base.json.gz")
    return [r["start"] for r in old["cases"] if start <= r["start"] < end]


def simulate(tape, raw, offers, trail, profile, sleeves, dates, end, stress_key, route=""):
    stress = STRESSES[stress_key]
    submitted = stressed_signals(offers, stress)
    originals = stressed_signals(raw, {"delay_entry": stress.get("delay_entry", 0)})
    arm = Arm("guarded-two-slot", mode="reference", guarded=True, pause_fix=False)
    previous = fills.TAKER, fills.SLIP
    cases = []
    try:
        fills.TAKER *= stress.get("commission", 1)
        fills.SLIP *= stress.get("slippage", 1)
        for start in dates:
            a = RoutedAccount(tape, submitted, trail, start, end, "PHASE_1", profile=profile,
                              arm=arm, raw=originals, sleeves=sleeves, stress=stress, route=route)
            for at in range(start, end, HOUR):
                a.step(at)
                if a.failure or a.stage == "FUNDED":
                    break
            cases.append(dict(start=start, end=at+HOUR, phases=a.phases, failure=a.failure,
                              failure_at=getattr(a, "failure_at", None), open_at_end=len(a.positions),
                              bound_only_failure=a.bound_failure, synchronized_dd_pct=100*a.synced_dd,
                              hourly_bound_dd_pct=100*a.challenge_drawdown, funnel=dict(a.funnel),
                              rejections=dict(a.blocked), entries=a.entries, positions=a.audit["positions"],
                              trades=a.trades, guard_events=a.guard_events, last_balance=a.balance,
                              fees=-sum(m["fees"] for m in a.months.values()),
                              funding=sum(m["funding"] for m in a.months.values()),
                              closed_slippage=sum(t["slippage"] for t in a.trades)))
    finally:
        fills.TAKER, fills.SLIP = previous
    result = dict(policy=asdict(arm), route=route, stress=stress, score=curve(cases, end), cases=cases)
    if dates[0] < SPLIT < end:
        result["discovery"] = curve(cases, SPLIT)
        result["internal"] = curve([c for c in cases if c["start"] >= SPLIT], end)
    return result


def identity(files):
    historical = ROOT / "scripts/research/commercial_a"
    inputs = [historical / f for f in ("accounts.py", "reference.py", "transfer.py", "evaluation.py",
                                         "signals.py", "screen.py", "third.py", "inputs.py")]
    inputs.extend([Path(__file__), Path(__file__).with_name("paths.py"), *files,
                   PARENT / "internal-freeze.json", PARENT / "inputs.json", PARENT / "prior-2024-manifest.json"])
    return dict(simulator=V2, python=platform.python_version(), numpy=np.__version__, pandas=pd.__version__,
                sources={str(p.relative_to(ROOT)): checksum(p) for p in inputs})
