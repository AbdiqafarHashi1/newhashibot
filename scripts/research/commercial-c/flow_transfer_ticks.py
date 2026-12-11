"""Replay the frozen Gold flow and its controls on ordered ticks, then join the frozen portfolio."""
from collections import Counter
import json

import numpy as np

from market import Panel
from paper import Replay
from portfolio import select_events
from quotes import OUT, HERE, atomic_json, checksum
from session_study import REPORT, SCENARIOS, read_gz, summarize
from study import compressed
from ticks import merge_ranges, read_ticks


def price_ordered(replay, events, manifest):
    if not events:
        return {}
    cfg = {"hold": 120, "target": 1.}
    ranges = merge_ranges([dict(e, key="flow") for e in events], {"flow": cfg})
    ticks = np.concatenate([read_ticks("XAUUSD", ranges, r) for r in sorted(manifest, key=lambda r: r["month"])])
    changes = Counter()
    for e in events:
        start, end = ticks[:, 0].searchsorted([e["at"] * 60_000, (e["at"] + cfg["hold"] + 1) * 60_000])
        ts, bid, ask = ticks[start:end].T
        replay.times["XAUUSD"] = (ts // 60_000).astype("int64")
        replay.values["XAUUSD"] = np.column_stack((bid, bid, bid, bid, ask, ask, ask, ask, np.ones(len(ts)), ts, ts))
        for key, delay, stressed in SCENARIOS:
            outcome = replay.trade(e, cfg, delay, stressed, True)
            changes[key] += int(outcome["state"] != e["outcomes"][key]["state"])
            e["outcomes"][key] = outcome
    return dict(changes)


def main():
    from quotes import CACHE, claim_usage, month_bounds

    for m in ("2026-04", "2026-05"):
        claim_usage(CACHE, "gold", *month_bounds(m), "development", "Mission-C")
    panel = Panel("transfer")
    replay = Replay(panel)
    receipt = read_gz(REPORT / "flow-gold-transfer.json.gz")
    manifest = [r for r in json.loads((OUT / "data-manifest.json").read_text())["inputs"]
                if r["month"] in panel.months and r["symbol"] == "XAUUSD"]
    sets = {t["candidate"]["rule"]: t["result"]["events"] for t in receipt["trials"]}
    events = [e for batch in sets.values() for e in batch]
    changes = price_ordered(replay, events, manifest)
    frozen = read_gz(OUT / "events-transfer.json.gz")["events"]
    ordered = read_gz(OUT / "ticks-transfer.json.gz")["outcomes"]
    for e in frozen:
        e["outcomes"] = {key: ordered[e["identity"]][key] for key, _, _ in SCENARIOS}
    gold = [e for e in frozen if e["symbol"] == "XAUUSD"]
    sets.update(three_gold=gold, four_frozen=frozen,
                gold_plus_flow=gold + sets["follow_flow"], four_plus_flow=frozen + sets["follow_flow"])
    arms, selections = {}, {}
    for name, rows in sets.items():
        kept, rejected = select_events(rows)
        s = summarize(rows, kept, rejected, {}, panel.daily)
        selections[name] = s.pop("selected_ids")
        del s["events"], s["rejected"]
        arms[name] = s
        print(name, s["completed"], s["wins"], s["profit_factor"], s["net_r"], s["scenarios"]["15_stress"]["net_r"])
    incremental = {}
    for control, combo in (("three_gold", "gold_plus_flow"), ("four_frozen", "four_plus_flow")):
        a, b = set(selections[control]), set(selections[combo])
        incremental[combo] = dict(added=sorted(b - a), displaced=sorted(a - b))
    compressed(REPORT / "flow-transfer-ordered.json.gz",
               dict(new_events=events, selections=selections, incremental=incremental))
    atomic_json(REPORT / "flow-transfer-ordered-summary.json",
                dict(arms=arms, original_archive_hashes={r["month"]: r["archive_sha256"] for r in manifest},
                     flow_tape_sha256=checksum(REPORT / "flow-gold-transfer.json.gz"),
                     frozen_events_sha256=checksum(OUT / "events-transfer.json.gz"),
                     frozen_ticks_sha256=checksum(OUT / "ticks-transfer.json.gz"),
                     code={p.name: checksum(p) for p in (HERE / "flow_transfer_ticks.py", HERE / "paper.py", HERE / "ticks.py",
                                                        HERE / "portfolio.py", HERE / "session_study.py")},
                     minute_to_tick_state_changes=changes))


if __name__ == "__main__":
    main()
