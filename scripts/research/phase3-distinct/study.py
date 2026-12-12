"""Frozen two-family study. Development must be saved before fixed later scoring."""
from __future__ import annotations
import argparse
from collections import Counter
import gzip
import hashlib
import itertools
import json
from pathlib import Path

import numpy as np
import pandas as pd

from market import Panel, SYMBOLS, ROOT, REPORT, MINUTE, restore, stamp, noise_features, relative_features
from execution import QuoteTape, replay, metrics

BLOCKS = {"development": ("2025-02-01", "2025-05-01"),
          "validation": ("2025-05-01", "2025-07-01"),
          "later": ("2025-07-01", "2025-09-01")}


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def fingerprint(value):
    return hashlib.sha256(encode(value).encode()).hexdigest()


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.suffix == ".gz":
        with gzip.GzipFile(filename=str(path),mode="wb",mtime=0) as f:
            f.write(encode(value).encode())
    else:
        path.write_text(json.dumps(value, indent=2, sort_keys=True, allow_nan=False) + "\n")


def source_hashes():
    files = sorted([*Path(__file__).parent.glob("*.py"), *Path(__file__).parent.glob("*.ts")]) + [REPORT / "PROTOCOL.md"]
    return {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in files}


def configurations():
    configs = []
    for symbol, session, multiplier, stop, exit_mode, hold in itertools.product(
            SYMBOLS, ("LONDON", "NEW_YORK"), (.75, 1.0, 1.25), (1.0, 1.5),
            ("FIXED_1_25R", "FIXED_2R", "BAND_RETURN"), (120, 240)):
        c = dict(family="SESSION_NOISE", symbol=symbol, session=session, multiplier=multiplier,
                 stop_atr=stop, exit_mode=exit_mode, hold_minutes=hold, lookback_sessions=14)
        c["id"] = "noise-" + fingerprint(c)[:16]
        configs.append(c)
    for lookback, gap, stop, reward, hold in itertools.product((24, 72), (1.0, 2.0),
                                                             (1.0, 1.5, 2.0), (1.25, 2.0, 3.0), (6, 12)):
        c = dict(family="FX_RELATIVE", lookback=lookback, rank_gap=gap, stop_atr=stop,
                 reward=reward, hold_minutes=hold*60, persistence=2)
        c["id"] = "relative-" + fingerprint(c)[:16]
        configs.append(c)
    assert len(configs) == 504
    return configs


class Features:
    def __init__(self, panel, until=None):
        self.noise, self.relative, self.diagnostics = {}, {}, {}
        for symbol in SYMBOLS:
            b = panel.bars(symbol, 30)
            if until is not None:
                b = b.loc[b.index.asi8 // 1_000_000 <= until]
            for session in ("LONDON", "NEW_YORK"):
                rows, diag = noise_features(b, session)
                self.noise[symbol, session] = rows
                self.diagnostics[symbol + ":" + session] = diag
        class View:
            def bars(self, symbol, minutes):
                b = panel.bars(symbol, minutes)
                return b.loc[b.index.asi8 // 1_000_000 <= until] if until is not None else b
        for lookback in (24, 72):
            self.relative[lookback], self.diagnostics["relative:" + str(lookback)] = relative_features(View(), lookback)

    def events(self, config):
        output = []
        if config["family"] == "SESSION_NOISE":
            rows = self.noise[config["symbol"], config["session"]]
            multiplier = config["multiplier"]
            for row in rows:
                if row["session_end"] - row["at"] < 30 * MINUTE:
                    continue
                upper = row["open"] * (1 + multiplier * row["sigma"])
                lower = row["open"] * (1 - multiplier * row["sigma"])
                previous_upper = row["open"] * (1 + multiplier * row["previous_sigma"])
                previous_lower = row["open"] * (1 - multiplier * row["previous_sigma"])
                side = 1 if row["close"] > upper and row["previous_close"] <= previous_upper else -1 if row["close"] < lower and row["previous_close"] >= previous_lower else 0
                if not side:
                    continue
                reward = {"FIXED_1_25R": 1.25, "FIXED_2R": 2.0, "BAND_RETURN": 3.0}[config["exit_mode"]]
                distance = config["stop_atr"] * row["atr"]
                deadline = min(row["at"] + config["hold_minutes"] * MINUTE, row["session_end"])
                event = {"configuration": config["id"], "symbol": config["symbol"], "at": row["at"],
                         "side": side, "reference": row["close"], "stop": row["close"] - side*distance,
                         "target": row["close"] + side*distance*reward, "deadline": deadline,
                         "feature": {k: row[k] for k in ("sigma", "previous_sigma", "atr", "historical_sessions", "elapsed_minutes")}}
                if config["exit_mode"] == "BAND_RETURN":
                    # Thresholds use previous sessions only; future current-session closes are never inputs.
                    event["band_exit"] = {r["at"]: r["open"]*(1+side*multiplier*r["sigma"])
                                          for r in rows if row["at"] < r["at"] <= deadline and r["day"] == row["day"]}
                output.append(event)
        else:
            for row in self.relative[config["lookback"]]:
                if min(row["gap"], row["previous_gap"]) < config["rank_gap"]:
                    continue
                distance, side = config["stop_atr"] * row["atr"], row["side"]
                output.append({"configuration": config["id"], "symbol": row["symbol"], "at": row["at"],
                               "side": side, "reference": row["close"], "stop": row["close"] - side*distance,
                               "target": row["close"] + side*distance*config["reward"],
                               "deadline": min(row["at"] + config["hold_minutes"]*MINUTE, row["session_end"]),
                               "feature": {k: row[k] for k in ("strong", "weak", "gap", "previous_gap", "scores", "atr")}})
        return output


def monthly_metrics(trades, first, last):
    periods = pd.date_range(first, last, freq="MS", tz="UTC")
    result = []
    for a, b in zip(periods[:-1], periods[1:]):
        start, end = int(a.timestamp()*1000), int(b.timestamp()*1000)
        ts = [t for t in trades if start <= t["start"] < end]
        result.append({"month": a.strftime("%Y-%m"), **metrics(ts, start, end)})
    return result


def measure(events, tapes, block, cost, delay):
    first, last = BLOCKS[block]
    start, end = stamp(first), stamp(last)
    trades, reasons = replay(events, tapes, start, end, cost, delay)
    return {"block": block, "cost": cost, "delay_minutes": delay,
            **metrics(trades, start, end), "months": monthly_metrics(trades, first, last),
            "blocked": reasons}, trades


def ranking(row):
    ordinary, adverse = row["ordinary"], row["adverse"]
    monthly = ordinary["months"]
    weakest = min(m["netR"] / max(2, m["maxDrawdownR"]) for m in monthly)
    return (-weakest, -adverse["conservative_netR"], row["configuration"]["id"])


def admissible(row):
    a, b = row["ordinary"], row["adverse"]
    pf_ok = (a["profitFactor"] is not None and a["profitFactor"] >= 1.1) or (a["grossLossR"] == 0 and a["grossWinR"] > 0)
    return (a["resolved"] >= 30 and sum(m["netR"] > 0 for m in a["months"]) >= 2
            and pf_ok and b["conservative_netR"] > 0
            and max(a["unresolved_fraction"], b["unresolved_fraction"]) <= .02)


def develop(panel, out):
    configs = configurations()
    features = Features(panel, stamp(BLOCKS["development"][1]))
    tapes = {s: QuoteTape(s, panel.frames[s]) for s in SYMBOLS}
    rows = []
    for i, config in enumerate(configs):
        events = features.events(config)
        ordinary, _ = measure(events, tapes, "development", "ordinary", 0)
        adverse, _ = measure(events, tapes, "development", "adverse", 0)
        row = {"configuration": config, "candidate_events": len(events), "ordinary": ordinary, "adverse": adverse}
        row["development_admissible"] = admissible(row)
        rows.append(row)
        if (i+1) % 36 == 0:
            print(json.dumps({"development_finished": i+1, "total": len(configs),
                              "admissible_so_far": sum(r["development_admissible"] for r in rows)}), flush=True)
    groups = {}
    for row in rows:
        c = row["configuration"]
        group = c["family"] + ":" + (c["symbol"]+":"+c["session"] if c["family"] == "SESSION_NOISE" else str(c["lookback"]))
        groups.setdefault(group, []).append(row)
    nominees = []
    for group, candidates in sorted(groups.items()):
        eligible = [r for r in candidates if r["development_admissible"]]
        fallback = [r for r in candidates if r["ordinary"]["entries"] > 0]
        pool = eligible or fallback
        if pool:
            chosen = sorted(pool, key=ranking)[0]
            nominees.append({"group": group, "configuration": chosen["configuration"],
                             "disposition": "DEVELOPMENT_NOMINEE" if eligible else "REJECTED_DIAGNOSTIC_ONLY",
                             "development_ordinary": chosen["ordinary"], "development_adverse": chosen["adverse"]})
    locked = {"schema": "phase3-distinct-nominations/v1", "protocolHash": source_hashes()[str((REPORT / 'PROTOCOL.md').relative_to(ROOT))],
              "configurationsHash": fingerprint(configs), "nominees": nominees,
              "selectionHash": fingerprint(nominees), "allDatesPreviouslyUsed": True,
              "validationConsultedForSelection": False, "blocks": BLOCKS, "code": source_hashes()}
    save(out / "development.json.gz", {"schema": "phase3-distinct-development/v1", "configurations": len(configs),
                                    "mechanisms": 2, "results": rows, "featureDiagnostics": features.diagnostics,
                                    "sourceManifests": panel.manifests, "code": source_hashes()})
    save(out / "frozen-selection.json", locked)
    print(json.dumps({"frozenSelectionHash": locked["selectionHash"], "groups": len(nominees),
                      "eligible_nominees": sum(n["disposition"] == "DEVELOPMENT_NOMINEE" for n in nominees)}), flush=True)


def evaluate(panel, out, control_file):
    lock = json.loads((out / "frozen-selection.json").read_text())
    if lock["selectionHash"] != fingerprint(lock["nominees"]):
        raise ValueError("FROZEN_NOMINATION_HASH_MISMATCH")
    if lock["protocolHash"] != source_hashes()[str((REPORT / 'PROTOCOL.md').relative_to(ROOT))]:
        raise ValueError("PROTOCOL_CHANGED_AFTER_SELECTION")
    features = Features(panel)
    tapes = {s: QuoteTape(s, panel.frames[s]) for s in SYMBOLS}
    all_rows, ledgers, events_by_id = [], {}, {}
    nominees = lock["nominees"]
    if control_file:
        control = json.loads(control_file.read_text())
        nominees = nominees + [{"group": "RETAINED_GOLD_CONTROL", "configuration": {"id": control["id"], "family": "CONTROL"},
                                "disposition": "UNCHANGED_CONTROL"}]
    for nominee in nominees:
        c = nominee["configuration"]
        events = control["events"] if c["family"] == "CONTROL" else features.events(c)
        events_by_id[c["id"]] = events
        scores = []
        for block, cost, delay in itertools.product(BLOCKS, ("ordinary", "adverse"), (0, 5, 15)):
            score, trades = measure(events, tapes, block, cost, delay)
            scores.append(score)
            ledgers[c["id"] + ":" + block + ":" + cost + ":" + str(delay)] = trades
        later = [s for s in scores if s["block"] in ("validation", "later") and s["delay_minutes"] == 0]
        ordinary_later = [s for s in later if s["cost"] == "ordinary"]
        passed = (nominee["disposition"] == "DEVELOPMENT_NOMINEE"
                  and all(s["conservative_netR"] > 0 and s["unresolved_fraction"] <= .02 for s in later)
                  and sum(s["resolved"] for s in ordinary_later) >= 30)
        all_rows.append({**nominee, "scores": scores, "integrationEvidencePassed": passed})
        print(json.dumps({"fixed_evaluation": c["id"], "disposition": nominee["disposition"],
                          "integrationEvidencePassed": passed,
                          "ordinaryLater": [{k:s[k] for k in ("block", "entries", "netR", "profitFactor")} for s in ordinary_later]}), flush=True)
    save(out / "evaluation.json.gz", {"schema": "phase3-distinct-evaluation/v1", "selectionHash": lock["selectionHash"],
                                  "nominees": all_rows, "featureDiagnostics": features.diagnostics,
                                  "sourceManifests": panel.manifests, "code": source_hashes(),
                                  "limitations": ["All intervals previously used; no independent holdout claim",
                                                  "Observed M5 bid/ask reference; conservative intrabar order and modeled costs",
                                                  "No target-account fills, actual delivery or provider certification"]})
    for name, value in (("trade-ledgers.json.gz", ledgers), ("frozen-events.json.gz", events_by_id)):
        with gzip.GzipFile(filename=str(out/name), mode="wb", mtime=0) as f:
            f.write(encode(value).encode())


def main():
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=("restore", "develop", "evaluate"))
    p.add_argument("--data", type=Path, default=ROOT / ".tmp/phase3-distinct/data")
    p.add_argument("--archive", type=Path)
    p.add_argument("--out", type=Path, default=REPORT)
    p.add_argument("--control", type=Path)
    a = p.parse_args()
    if a.command == "restore":
        if not a.archive:
            p.error("--archive is required for restore")
        receipt = restore(a.archive, a.data)
        panel = Panel(a.data)
        save(a.out/"data-receipt.json", {**receipt, "manifests": panel.manifests,
                                      "rows": sum(len(f) for f in panel.frames.values()),
                                      "sourceTicks": sum(m["ticks"] for m in panel.manifests)})
        print(json.dumps({"restored": len(panel.manifests), "rows": sum(len(f) for f in panel.frames.values())}))
    elif a.command == "develop":
        develop(Panel(a.data), a.out)
    else:
        evaluate(Panel(a.data), a.out, a.control)


if __name__ == "__main__":
    main()
