"""Reprice the original five-R GBP and JPY mechanisms on the two payoff replication periods."""
import argparse
import json
import subprocess

import numpy as np

from bridge import export
from market import CONTROLS, Panel, PERIODS
from paper import Replay
from payoff_inputs import BLOCKS
from payoff_portfolio import measure, paired_interval, pool
from portfolio import event_id, select_events
from quotes import CACHE, HERE, atomic_json, checksum
from session_study import REPORT, SCENARIOS, read_gz
from study import code_pins, compressed, fingerprint, get_entries
from ticks import merge_ranges, read_ticks


def paths(phase):
    month, start, end = BLOCKS[phase]
    PERIODS[phase] = ([month], start, end)
    input_path = REPORT / f"payoff-{phase}-inputs.json"
    manifest = json.loads(input_path.read_text())["symbols"]
    bridge = export(phase)
    native = CACHE / f"native-{phase}.json"
    subprocess.run(["node", str(HERE / "native.mjs"), str(bridge), str(native)], check=True)
    evidence = json.loads(native.read_text())
    panel = Panel(phase)
    replay = Replay(panel)
    definitions, events = {}, []
    source_funnel = {}
    for name in ("gbp_rsi2", "yen_band"):
        symbol, native_id, hold = CONTROLS[name]
        cfg = dict(scope="fx", rule=name, timeframe=60 if name == "yen_band" else 15, stop="source", hold=hold, target=5.)
        cfg_id = fingerprint(cfg)[:12]
        definitions[cfg_id] = cfg
        rows, funnel = get_entries(replay, cfg)
        source = {(e["at"], e["side"]): e for e in evidence["events"] if e["id"] == native_id}
        assert len(source) == len(rows)
        source_funnel[cfg_id] = {"native_id": native_id, "source": evidence["stats"][native_id], "commercial": funnel}
        for e in rows:
            original = source[(e["at"], e["side"])]
            assert np.isclose(e["entry"] + 5 * e["side"] * e["risk"], original["target"], rtol=1e-9)
            events.append(dict(e, key=cfg_id, identity=event_id(cfg, e), source_stop=original["stop"], source_target=original["target"]))
        group = [e for e in events if e["key"] == cfg_id]
        if not group:
            continue
        ticks = read_ticks(symbol, merge_ranges(group, definitions), manifest[symbol])
        for e in group:
            at = e["at"]
            left, right = ticks[:, 0].searchsorted([at*60000, (at+hold+1)*60000])
            t, bid, ask = ticks[left:right].T
            replay.times[symbol] = (t // 60000).astype("int64")
            replay.values[symbol] = np.column_stack((bid,bid,bid,bid,ask,ask,ask,ask,np.ones(len(t)),t,t))
            e["outcomes"] = {k: replay.trade(e,cfg,d,s,True) for k,d,s in SCENARIOS}
    result = {"definitions": definitions, "events": events, "dates": panel.daily, "funnels": source_funnel,
              "source_sha256": checksum(input_path), "native_export_sha256": checksum(native),
              "bridge_sha256": checksum(bridge), "protocol_sha256": checksum(REPORT / "NATIVE-PAYOFF.md"),
              "code": {**code_pins(), "payoff_native.py": checksum(HERE / "payoff_native.py"), "ticks.py": checksum(HERE / "ticks.py")}}
    compressed(REPORT / f"payoff-native-{phase}-paths.json.gz", result)
    print(phase, {cfg["rule"]: sum(e["key"] == k for e in events) for k,cfg in definitions.items()}, flush=True)


def grade(persist=True):
    primary_keys = json.loads((REPORT / "payoff-freeze.json").read_text())["choices"]["combined_primary"]
    all_rows, tables, ids, pins = {}, {}, {}, {}
    for phase in BLOCKS:
        new_path = REPORT / f"payoff-native-{phase}-paths.json.gz"
        base_path = REPORT / f"payoff-{phase}-paths.json.gz"
        pins.update({str(p): checksum(p) for p in (new_path, base_path)})
        native = read_gz(new_path)
        base = read_gz(base_path)
        definitions = native["definitions"]
        gold_filter = set(base["filter_ids"]) if "ab410797cdba" in primary_keys else set()
        offers = [e for e in base["events"] if e["key"] in primary_keys or e["identity"] in gold_filter]
        all_native = native["events"]
        arms = {cfg["rule"]: [e for e in all_native if e["key"] == k] for k, cfg in definitions.items()}
        arms.update(pair=all_native, combined_primary=offers, combined_plus_native=offers+all_native)
        panels = {name: select_events(rows)[0] for name, rows in arms.items()}
        dates = base["dates"]
        assert dates == native["dates"]
        all_rows[phase] = dates, panels
        tables[phase] = {name: measure(rows,dates) for name, rows in panels.items()}
        ids[phase] = {name: [e["identity"] for e in rows] for name, rows in panels.items()}
    pooled = {name: pool([(dates, p[name]) for dates,p in all_rows.values()]) for name in panels}
    blocks = [(dates, p["combined_plus_native"], p["combined_primary"]) for dates,p in all_rows.values()]
    result = {"sources_sha256": pins, "protocol_sha256": checksum(REPORT / "NATIVE-PAYOFF.md"), "selected_ids": ids,
              "blocks": tables, "pooled": pooled,
              "paired_overlay_difference": {k: paired_interval(blocks,k) for k in ("5","5_stress","15_stress")}}
    if persist:
        atomic_json(REPORT / "payoff-native.json",result)
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("phase", choices=[*BLOCKS,"grade"])
    phase = p.parse_args().phase
    if phase == "grade":
        for name, r in grade()["pooled"].items():
            print(name, r["filled_per_day"], r["scenarios"]["5"]["profit_factor"], r["scenarios"]["15_stress"]["net_r"])
    else:
        paths(phase)
