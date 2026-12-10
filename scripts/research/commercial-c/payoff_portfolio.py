"""Freeze complementary portfolio choices from discovery and evaluate their realized payoff paths."""
import argparse
from collections import Counter
from itertools import combinations
import json

import numpy as np

from payoff_audit import date_of, economy, pf_pass, risk_path
from payoff_inputs import BLOCKS
from payoff_paths import FILTER, definitions
from portfolio import select_events
from quotes import HERE, OUT, atomic_json, checksum
from session_study import REPORT, SCENARIOS, read_gz
from study import compressed


def portfolios(configs):
    gold = {k for k, c in configs.items() if c["scope"] == "gold"}
    keys = sorted(configs)
    out = [c for size in range(1, len(keys) + 1) for c in combinations(keys, size)]
    rest = sorted(set(keys) - gold)
    out += [tuple(sorted((FILTER, *c))) for size in range(len(rest) + 1) for c in combinations(rest, size)]
    return out


def select(ledger, keys):
    keys = set(keys)
    filtered = set(ledger.get("filter_ids", ())) if FILTER in keys else set()
    candidates = [e for e in ledger["events"] if e["key"] in keys or e["identity"] in filtered]
    return select_events(candidates)[0]


def settled(e, scenario):
    o = e["outcomes"][scenario]
    if "net_r" not in o:
        return None
    t = o["exit_time_bounds_ms"][-1] if o.get("exit_time_bounds_ms") else o["exit_at"] * 60000 + 59999
    return (t, e["identity"], o["net_r"])


def stats(rows, scenario):
    closed = [s for e in rows if (s := settled(e, scenario)) is not None]
    return {**economy([v[2] for v in closed]), **risk_path(closed),
            "states": dict(Counter(e["outcomes"][scenario]["state"] for e in rows))}


def measure(rows, dates):
    scenarios = {k: stats(rows, k) for k, _, _ in SCENARIOS}
    months = sorted({d[:7] for d in dates})
    monthly = {}
    for month in months:
        group = [e for e in rows if e["day"].startswith(month)]
        monthly[month] = {k: stats(group, k) for k in ("5", "5_stress", "15_stress")}
    realized = {}
    for key in ("5", "5_stress", "15_stress"):
        closed = [s for e in rows if (s := settled(e, key)) is not None]
        settlement_months = set(months) | {date_of(t // 60000)[:7] for t, _, _ in closed}
        realized[key] = {m: sum(v for t, _, v in closed if date_of(t // 60000).startswith(m)) for m in sorted(settlement_months)}
    fills = Counter(e["day"] for e in rows if "net_r" in e["outcomes"]["5"])
    base = scenarios["5"]
    frequency = base["completed"] / len(dates)
    positive_months = all(monthly[m]["5"]["net_r"] > 0 for m in months)
    profitable = pf_pass(base) and positive_months and all(scenarios[k]["net_r"] > 0 for k in ("5_stress", "15_stress"))
    stress_months = all(monthly[m][k]["net_r"] > 0 for m in months for k in ("5_stress", "15_stress"))
    return {"weekdays": len(dates), "selected": len(rows), "filled_per_day": frequency,
            "days_at_least_four": sum(fills[d] >= 4 for d in dates), "zero_fill_days": sum(fills[d] == 0 for d in dates),
            "scenarios": scenarios, "cohort_months": monthly, "settlement_net_r_by_month": realized,
            "economic_pass": profitable, "positive_base_months": positive_months, "both_stresses_positive_every_month": stress_months,
            "frequency_floor": frequency >= 4, "four_to_five": 4 <= frequency <= 5,
            "actual_deliveries": None}


def preference(row):
    scenarios, months = row["scenarios"], row["cohort_months"]
    stressed = [m[k]["expectancy_r"] for m in months.values() for k in ("5_stress", "15_stress")]
    return (row["economic_pass"], row["both_stresses_positive_every_month"], row["four_to_five"],
            row["positive_base_months"], pf_pass(scenarios["5"]),
            -max(scenarios[k]["longest_losing_run"] for k in ("5", "5_stress", "15_stress")),
            -max(scenarios[k]["max_closed_drawdown_r"] for k in ("5", "5_stress", "15_stress")),
            min(x if x is not None else -float("inf") for x in stressed), scenarios["5"]["completed"])


def freeze(persist=True):
    frozen, configs = definitions()
    ledger_path = REPORT / "payoff-discovery-paths.json.gz"
    ledger = read_gz(ledger_path)
    choices, matrix = {}, {}
    for keys in portfolios(configs):
        name = "+".join(keys)
        selected = select(ledger, keys)
        matrix[name] = {"keys": list(keys), **measure(selected, ledger["dates"])}
    assert len(matrix) == 71
    def combined(row):
        scopes = {configs[k]["scope"] if k != FILTER else "gold" for k in row["keys"]}
        return "fx" in scopes and bool({"silver", "gold"} & scopes)
    def best(rows):
        return max(sorted(rows), key=lambda key: preference(matrix[key]))
    full = [k for k, r in matrix.items() if combined(r) and r["economic_pass"] and r["frequency_floor"]]
    throughput = [k for k, r in matrix.items() if combined(r) and r["frequency_floor"]]
    economic = [k for k, r in matrix.items() if r["economic_pass"] and not r["frequency_floor"]]
    if full or throughput:
        choices["combined_primary"] = matrix[best(full or throughput)]["keys"]
    if economic:
        choices["economic_sparse"] = matrix[best(economic)]["keys"]
    choices["static_four"] = sorted(frozen)
    choices["three_gold"] = sorted(k for k, c in frozen.items() if c["scope"] == "gold")
    choices["six_unfiltered"] = sorted(configs)
    choices["filtered_gold"] = [FILTER]
    for k, cfg in configs.items():
        if cfg["scope"] == "silver":
            choices["silver_" + cfg["rule"]] = [k]
    receipt = {"algorithm_sha256": checksum(HERE / "payoff_portfolio.py"), "paths_sha256": checksum(ledger_path),
               "protocol_sha256": checksum(REPORT / "PAYOFF-PROTOCOL.md"), "alternatives": len(matrix),
               "economic_pass_count": sum(r["economic_pass"] for r in matrix.values()),
               "combined_pass_count": len(full), "choices": choices,
               "choices_discovery": {n: matrix["+".join(keys)] for n, keys in choices.items()}}
    if persist:
        compressed(REPORT / "payoff-subsets.json.gz", matrix)
        atomic_json(REPORT / "payoff-freeze.json", receipt)
    return receipt, matrix


def paired_interval(blocks, field):
    rng = np.random.default_rng(289)
    total = np.zeros(5000)
    days = 0
    for dates, selected, reference in blocks:
        def daily(rows):
            out = Counter()
            for e in rows:
                out[e["day"]] += e["outcomes"][field].get("net_r", 0.)
            return out
        a, b = daily(selected), daily(reference)
        differences = np.array([a[d] - b[d] for d in dates])
        n = len(dates)
        starts = rng.integers(n, size=(5000, (n + 4) // 5))
        indices = ((starts[:, :, None] + np.arange(5)) % n).reshape(5000, -1)[:, :n]
        total += differences[indices].sum(axis=1)
        days += n
    return {"difference_r_per_day": sum(sum(e["outcomes"][field].get("net_r", 0.) for e in a) -
            sum(e["outcomes"][field].get("net_r", 0.) for e in b) for _, a, b in blocks) / days,
            "paired_five_day_95": np.quantile(total / days, [.025, .975]).tolist()}


def pool(blocks):
    rows = [e for _, group in blocks for e in group]
    dates = [d for days, _ in blocks for d in days]
    result = measure(rows, dates)
    for k, _, _ in SCENARIOS:
        risks = [stats(group, k) for _, group in blocks]
        for risk in ("longest_losing_run", "max_closed_drawdown_r"):
            result["scenarios"][k][risk] = max(r[risk] for r in risks)
    return result


def grade(persist=True):
    decision = REPORT / "payoff-freeze.json"
    choices = json.loads(decision.read_text())["choices"]
    paths = {p: REPORT / f"payoff-{p}-paths.json.gz" for p in BLOCKS}
    ledgers = {p: read_gz(path) for p, path in paths.items()}
    outputs, selections = {}, {}
    for phase, ledger in ledgers.items():
        selections[phase] = {name: select(ledger, keys) for name, keys in choices.items()}
        outputs[phase] = {name: measure(selected, ledger["dates"]) for name, selected in selections[phase].items()}
    pooled, intervals = {}, {}
    for name in choices:
        blocks = [(ledgers[p]["dates"], selections[p][name], selections[p]["static_four"]) for p in paths]
        pooled[name] = pool([(dates, selected) for dates, selected, _ in blocks])
        intervals[name] = {"pooled": {k: paired_interval(blocks, k) for k in ("5", "5_stress", "15_stress")}}
        for phase, block in zip(paths, blocks, strict=True):
            intervals[name][phase] = {k: paired_interval([block], k) for k in ("5", "5_stress", "15_stress")}
    receipt = {"freeze_sha256": checksum(decision), "source_hashes": {p: checksum(path) for p, path in paths.items()},
               "choices": choices, "blocks": outputs, "pooled": pooled, "paired_vs_frozen_four": intervals,
               "selected_ids": {p: {n: [e["identity"] for e in rows] for n, rows in arms.items()} for p, arms in selections.items()}}
    if persist:
        atomic_json(REPORT / "payoff-replication.json", receipt)
    return receipt


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("phase", choices=("freeze", "grade"))
    phase = p.parse_args().phase
    if phase == "freeze":
        decision, _ = freeze()
        print("Economic passes", decision["economic_pass_count"], "combined with frequency", decision["combined_pass_count"])
        results = decision["choices_discovery"]
    else:
        results = grade()["pooled"]
    for name, r in results.items():
        b = r["scenarios"]["5"]
        print(name, round(r["filled_per_day"], 2), b["wins"], b["completed"], b["profit_factor"],
              r["scenarios"]["15_stress"]["net_r"], b["longest_losing_run"])
