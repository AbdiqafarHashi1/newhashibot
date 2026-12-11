"""Standalone subscriber screens, a frozen portfolio and matched regime ablation."""
import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess

from acquire import HERE, ROOT, checksum, read_json
from panel import DAY, FIVE, HOUR, load_panel
from profit_first import bootstrap, metrics, offers, prepared
from profit_proposals import BLOCKS
from qualify import lock
from run import write_gz
from signal_mode_inputs import FOLDS, REPORT, SOURCE, manifest, prepare
from strategies import Offer
from subscriber import Geometry, trade

NEW = ("SM-trend-pullback", "SM-range-rotation", "SM-session-break", "SM-inside-flag", "SM-failed-extreme")
ARMS = ((5, 8), (5, 15), (15, 8), (15, 15), (0, 8))
REPLAY = Path(__file__).with_name("signal_mode_replay.ts")
ENGINE = ROOT / "supabase/functions/_shared/vip-engine/signal_mode.ts"
PRIMARY = "5m/8bps"


def node(*args, payload=None):
    run = subprocess.run(["node", "--import", "tsx", str(REPLAY), *map(str, args)], cwd=ROOT, check=True,
                         input=json.dumps(payload, allow_nan=False) if payload is not None else None,
                         stdout=subprocess.PIPE, text=True)
    return json.loads(run.stdout)


def assemble(store, fold):
    source = manifest(fold)
    prior = offers(fold)
    end, first, last = BLOCKS[fold][1], prior["first"], prior["last"]
    directory = prepare(store, fold, last)
    proposals = node("candidates", directory, first, last)
    tape = load_panel(store, end, source)
    rows = []
    for p in proposals:
        side = 1 if p["direction"] == "LONG" else -1
        width = abs(p["entry"] - p["stop"])
        cfg = dict(width=1, target=abs(p["target"] - p["entry"]) / width, hours=24)
        offer = Offer(p["confirmedAt"], p["symbol"], side, p["entry"], width, 0, p["family"], "", p["at"])
        plan = Geometry(offer.entry, p["stop"], p["target"], width)
        rows.append(dict(id=p["id"], family=offer.family, symbol=offer.symbol, side=side, aligned=p["aligned"],
                         efficiency=p["efficiency"], at=offer.at, watch_at=offer.watch_at, price=offer.entry,
                         entry_min=p["low"], entry_max=p["high"], stop=plan.stop, target=plan.target,
                         deadline=offer.at + DAY, reference_until=p["referenceUntil"],
                         arrivals={lag: trade(tape, offer, cfg, lag, last, plan=plan) for lag in (0, 5, 15)}))
    rows.sort(key=lambda r: (r["at"], r["id"]))
    return dict(fold=fold, input_manifest=checksum(SOURCE), archives=len(source["archives"]),
                engine_sha256=checksum(ENGINE), rows=rows)


def named_groups(combined):
    return {"combined": dict(families=combined, route=True),
            "combined_unrouted": dict(families=combined, route=False),
            "new_all": dict(families=NEW, route=True),
            "new_all_unrouted": dict(families=NEW, route=False)}


def assess(fold, groups):
    data = offers(fold)
    new = read_json(REPORT / f"{fold}-candidates.json.gz")
    if new["engine_sha256"] != checksum(ENGINE) or new["input_manifest"] != checksum(SOURCE):
        raise ValueError("Signal inputs or entry definitions changed")
    data["rows"].extend(new["rows"])
    days = prepared(data)
    selected = admit_rows(data["rows"], groups)
    return {name: score(rows, days) for name, rows in selected.items()}


def admit_rows(rows, groups):
    by_id = {r["id"]: r for r in rows}
    if len(by_id) != len(rows):
        raise ValueError("Duplicate setup identity")
    choices = []
    for r in by_id.values():
        # An archived reference's first subsequent quarter-hour is the scanner's first exit observation.
        until = r.get("reference_until", r["arrivals"]["0"]["until"])
        until = (until + 3 * FIVE - 1) // (3 * FIVE) * (3 * FIVE)
        choices.append(dict(id=r["id"], family=r["family"], symbol=r["symbol"], at=r["at"], until=until,
                            direction="LONG" if r["side"] == 1 else "SHORT", aligned=r.get("aligned", True)))
    admitted = node("admit", payload=dict(rows=choices, portfolios=groups))
    return {name: [by_id[i] for i in ids] for name, ids in admitted.items()}


def score(rows, days):
    stats = {}
    for lag, bps in ARMS:
        arm = metrics(rows, days, lag, bps, details=True)
        arm["calendar_days"] = len(days)
        filled_days = {r["arrivals"][str(lag)].get("exit_day") for r in rows}
        arm["zero_close_days"] = sum(d not in filled_days for d in days)
        stats[f"{lag}m/{bps}bps"] = arm
    return stats


def book(fold, combined=None):
    prior = offers(fold)
    groups = {name: dict(families=[name], route=True) for name in [*prior["configs"], *NEW]}
    if combined is not None:
        groups.update(named_groups(combined))
    return assess(fold, groups)


def select():
    screens = {f: book(f) for f in FOLDS[:2]}
    configs = offers("discovery")["configs"]
    passing, both_blocks = [], []
    for family, stats in screens["discovery"].items():
        primary = stats[PRIMARY]
        second = screens["december"][family][PRIMARY]
        if configs.get(family, {}).get("hours", 24) > 48 or primary["completed"] < 40 or second["completed"] < 10:
            continue
        if primary["net_r"] + second["net_r"] > 0:
            passing.append(family)
        if primary["net_r"] > 0 and second["net_r"] > 0:
            both_blocks.append(family)
    return dict(families=sorted(passing), positive_in_both_blocks=sorted(both_blocks),
                primary=PRIMARY, source_sha256=checksum(SOURCE),
                protocol_sha256=checksum(REPORT / "PROTOCOL.md"), engine_sha256=checksum(ENGINE),
                discovery_tapes={f: [checksum(HERE / f"profit-{f}-tape.json.gz"),
                                     checksum(REPORT / f"{f}-candidates.json.gz")] for f in FOLDS[:2]})


def report(fold):
    selected = read_json(REPORT / "selection.json")
    if select() != selected:
        raise ValueError("Decision lock differs from the selection evidence")
    stats = book(fold, selected["families"])
    deltas = {}
    for group in ("new_all", "combined"):
        on, off = (stats[n][PRIMARY]["daily_exit_r"] for n in (group, group + "_unrouted"))
        delta = [on[d] - off[d] for d in on]
        deltas[group] = dict(r_per_day=sum(delta) / len(delta), paired_seven_day_95=bootstrap(delta))
    for arms in stats.values():
        for arm in arms.values():
            # Individual trade records and the admission digest reproduce the full daily path.
            arm.pop("daily_admissions")
            arm.pop("daily_exit_r")
    return dict(fold=fold, selection_sha256=checksum(REPORT / "selection.json"), books=stats,
                routing_difference=deltas, delivered=None, actual_subscriber_fills=None)


def persistence():
    """Longer follow-through from already retained proposals. Each original fold starts flat."""
    selected = read_json(REPORT / "selection.json")
    if select() != selected:
        raise ValueError("Selection evidence differs")
    if set(selected["families"]).intersection(NEW):
        raise ValueError("The extended archive lacks these new families")
    dates, sources, merged = [], {}, {}
    for fold in ("winter", "spring", "summer", "autumn"):
        data = offers(fold)
        dates.extend(prepared(data))
        groups = {f: dict(families=[f], route=True) for f in data["configs"]}
        groups["combined"] = dict(families=selected["families"], route=True)
        for name, rows in admit_rows(data["rows"], groups).items():
            merged.setdefault(name, []).extend(rows)
        sources[fold] = checksum(HERE / f"profit-{fold}-tape.json.gz")
    result = {}
    for name, rows in merged.items():
        result[name] = score(rows, dates)
        for key, arm in result[name].items():
            lag = key.split("m/")[0]
            actions = Counter(r["day"] for r in rows if "exit_day" in r["arrivals"][lag])
            arm["days_with_four"] = sum(actions[d] >= 4 for d in dates)
            arm["days_with_five"] = sum(actions[d] >= 5 for d in dates)
            arm["days_without_actionable_close"] = sum(actions[d] == 0 for d in dates)
            arm.pop("daily_admissions")
            arm.pop("daily_exit_r")
    return dict(sources=sources, selection_sha256=checksum(REPORT / "selection.json"),
                books=result, delivered=None, actual_subscriber_fills=None)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["candidates", "select", "report", "persistence"])
    parser.add_argument("--fold", choices=FOLDS)
    parser.add_argument("--store", type=Path)
    args = parser.parse_args()
    if args.stage == "select":
        decision = select()
        lock(REPORT / "selection.json", decision)
        print("Frozen families", decision["families"])
    elif args.stage == "persistence":
        receipt = persistence()
        write_gz(REPORT / "persistence.json.gz", receipt)
        print("Calendar days", receipt["books"]["combined"][PRIMARY]["calendar_days"])
    elif args.stage == "candidates" and args.store and args.fold:
        receipt = assemble(args.store, args.fold)
        write_gz(REPORT / f"{args.fold}-candidates.json.gz", receipt)
        print(args.fold, len(receipt["rows"]), "confirmed proposals before regime selection")
    elif args.stage == "report" and args.fold:
        receipt = report(args.fold)
        write_gz(REPORT / f"{args.fold}-results.json.gz", receipt)
        group = receipt["books"]["combined"][PRIMARY]
        print(args.fold, {k: group[k] for k in ("completed", "profit_factor", "expectancy_r", "closed_per_day")})
    else:
        parser.error("Candidates needs --store and --fold; report needs --fold")
