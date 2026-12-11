"""Apply the revised economics to the 15 original subsets using their existing ordered paths."""
from itertools import combinations
import json

from payoff_paths import definitions
from payoff_portfolio import measure, pool, select
from quotes import HERE, OUT, atomic_json, checksum
from ranking_bound import FOLDS
from session_study import REPORT, read_gz


def run(persist=True):
    dates_path = REPORT / "adaptive-replication-summary.json"
    prior = json.loads(dates_path.read_text())["periods"]
    pins = {str(dates_path): checksum(dates_path)}
    frozen, _ = definitions()
    cohorts = {}
    per_phase = {}
    for phase in FOLDS:
        if phase in ("june", "august"):
            path = REPORT / f"adaptive-{phase}-channel.json.gz"
            offers = read_gz(path)["events"]
        else:
            path = OUT / f"events-{phase}.json.gz"
            offers = read_gz(path)["events"]
            tape = OUT / f"ticks-{phase}.json.gz"
            outcomes = read_gz(tape)["outcomes"]
            pins[str(tape)] = checksum(tape)
            for e in offers:
                e["outcomes"] = outcomes[e["identity"]]
        pins[str(path)] = checksum(path)
        dates = prior[phase]["dates"]
        for size in range(1, len(frozen) + 1):
            for keys in combinations(sorted(frozen), size):
                name = "+".join(keys)
                rows = select({"events": offers}, keys)
                cohorts.setdefault(name, []).append((dates, rows))
                per_phase.setdefault(name, {})[phase] = measure(rows, dates)
    combined = {name: pool(blocks) for name, blocks in cohorts.items()}
    result = {"scope": "descriptive reconsideration of all frozen subsets on five previously inspected periods",
              "sources_sha256": pins, "code_sha256": checksum(HERE / "payoff_static.py"),
              "subsets": len(combined), "any_economic_pass": any(r["economic_pass"] for r in combined.values()),
              "pooled": combined, "periods": per_phase}
    if persist:
        atomic_json(REPORT / "payoff-static.json", result)
    return result


if __name__ == "__main__":
    result = run()
    print("Passes", [k for k, r in result["pooled"].items() if r["economic_pass"]])
    for k, r in sorted(result["pooled"].items(), key=lambda item: -(item[1]["scenarios"]["5"]["profit_factor"] or 0))[:3]:
        print(k, r["scenarios"]["5"]["profit_factor"], r["filled_per_day"], r["scenarios"]["15_stress"]["net_r"])
