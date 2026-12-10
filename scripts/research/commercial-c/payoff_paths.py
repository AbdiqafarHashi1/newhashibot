"""Price the missing payoff-nomination paths without re-running earlier discovery screens."""
import argparse
import json

import numpy as np

from market import Panel, PERIODS
from paper import Replay
from payoff_inputs import BLOCKS, acquire
from portfolio import event_id
from quotes import CACHE, HERE, OUT, checksum
from session_study import REPORT, SCENARIOS, read_gz
from spot_flow import MONTHS as FLOW_MONTHS, fetch_phase, flow_bars
from study import code_pins, compressed, fingerprint, get_entries, simulate
from ticks import merge_ranges, read_ticks


FILTER = "ab410797cdba"


def definitions():
    audit = json.loads((REPORT / "payoff-audit.json").read_text())
    frozen = {fingerprint(c)[:12]: c for c in json.loads((OUT / "frozen.json").read_text())}
    nominees = {r["definition_id"]: r["candidate"] for r in audit["rows"] if r["trial"] in audit["nominated_trials"]}
    assert set(nominees) - set(frozen) == {"96bdd43ed7ea", "9cc8b12cf848", FILTER}
    return frozen, {**frozen, **{k: v for k, v in nominees.items() if k != FILTER}}


def priced(phase):
    frozen, configs = definitions()
    inputs = {str(REPORT / "payoff-audit.json"): checksum(REPORT / "payoff-audit.json")}
    if phase == "discovery":
        panel = Panel(phase)
        replay = Replay(panel)
        archived = OUT / "events-discovery.json.gz"
        stream = read_gz(archived)["events"]
        inputs[str(archived)] = checksum(archived)
        flow_path = REPORT / "flow-gold-discovery.json.gz"
        arm = next(r for r in read_gz(flow_path)["trials"] if fingerprint(r["candidate"])[:12] == FILTER)
        flow_ids = {e["identity"] for e in arm["result"]["events"]}
        inputs[str(flow_path)] = checksum(flow_path)
        silver_source = OUT / "data-manifest.json"
        inputs[str(silver_source)] = checksum(silver_source)
        rows = json.loads(silver_source.read_text())["inputs"]
        for r in rows:
            if r["month"] in panel.months:
                local = json.loads((CACHE / "quotes" / f"{r['symbol']}-{r['month']}.json").read_text())
                assert local["rows_sha256"] == r["rows_sha256"] and local["archive_sha256"] == r["archive_sha256"]
        todo = {k: c for k, c in configs.items() if k not in frozen}
    else:
        month, start, end = BLOCKS[phase]
        PERIODS[phase] = ([month], start, end)
        source = acquire(phase)["symbols"]
        dealer_path = REPORT / f"payoff-{phase}-inputs.json"
        inputs[str(dealer_path)] = checksum(dealer_path)
        FLOW_MONTHS[phase] = [month]
        fetch_phase(phase, ["PAXGUSDT"])
        flow_path = REPORT / f"spot-{phase}-inputs.json"
        inputs[str(flow_path)] = checksum(flow_path)
        imbalance = flow_bars("PAXGUSDT", phase, 5).imbalance
        panel = Panel(phase, symbols=[s for s, r in source.items() if "archive_sha256" in r])
        replay = Replay(panel)
        todo, stream, flow_ids = configs, [], set()
    funnels = {}
    for key, cfg in todo.items():
        offers, funnels[key] = get_entries(replay, cfg)
        for e in offers:
            row = dict(e, key=key, identity=event_id(cfg, e))
            if phase == "discovery":
                row["outcomes"] = {k: simulate(replay, row, cfg, d, s, True) for k, d, s in SCENARIOS}
            elif cfg["scope"] == "gold":
                if e["rule"] == "pullback":
                    flow_ids.add(row["identity"])
                else:
                    previous, current = imbalance.reindex([e["at"] - 5, e["at"]])
                    if np.isfinite(previous + current) and e["side"] * (current - previous) > 0:
                        flow_ids.add(row["identity"])
            stream.append(row)
    assert flow_ids.issubset({e["identity"] for e in stream if e["symbol"] == "XAUUSD"})
    if phase != "discovery":
        for symbol in sorted({e["symbol"] for e in stream}):
            rows = [e for e in stream if e["symbol"] == symbol]
            ticks = read_ticks(symbol, merge_ranges(rows, configs), source[symbol])
            for e in rows:
                cfg = configs[e["key"]]
                at = e["at"]
                left, right = ticks[:, 0].searchsorted([at * 60000, (at + cfg["hold"] + 1) * 60000])
                ts, bid, ask = ticks[left:right].T
                replay.times[symbol] = (ts // 60000).astype("int64")
                replay.values[symbol] = np.column_stack((bid, bid, bid, bid, ask, ask, ask, ask, np.ones(len(ts)), ts, ts))
                e["outcomes"] = {k: simulate(replay, e, cfg, d, s, True) for k, d, s in SCENARIOS}
    assert len({e["identity"] for e in stream}) == len(stream)
    code = {**code_pins(), **{str(p.relative_to(HERE.parents[2])): checksum(p) for p in
            [HERE / n for n in ("payoff_paths.py", "payoff_inputs.py", "spot_flow.py", "portfolio.py", "ticks.py")]}}
    result = {"dates": panel.daily, "events": stream, "filter_ids": sorted(flow_ids), "new_funnels": funnels,
              "source_hashes": inputs, "code": code, "method": "minute_envelope" if phase == "discovery" else "ordered_quotes",
              "protocol": checksum(REPORT / "PAYOFF-PROTOCOL.md"), "nominations": checksum(REPORT / "PAYOFF-NOMINATIONS.md")}
    compressed(REPORT / f"payoff-{phase}-paths.json.gz", result)
    print(phase, len(stream), "distinct confirmed identities,", len(flow_ids), "in the filtered Gold bundle", flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("phase", choices=["discovery", *BLOCKS])
    priced(p.parse_args().phase)
