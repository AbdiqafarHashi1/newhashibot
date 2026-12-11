"""Compute exact hindsight bounds for changing only simultaneous channel priorities."""
from itertools import combinations, groupby
import json
from math import isclose

from portfolio import legs, select_events
from quotes import HERE, OUT, atomic_json, checksum
from session_study import REPORT, read_gz


FOLDS = ("transfer", "june", "july", "august", "review")
FIELDS = ("fills", "wins", "gain", "loss", "stress_5", "stress_15", "base_net")


def contribution(event):
    outcomes = event["outcomes"]
    value = outcomes["5"].get("net_r")
    net = value if value is not None else 0.
    return {
        "fills": int(value is not None),
        "wins": int(net > 0),
        "gain": max(net, 0.),
        "loss": max(-net, 0.),
        "stress_5": outcomes["5_stress"].get("net_r", 0.),
        "stress_15": outcomes["15_stress"].get("net_r", 0.),
        "base_net": net,
    }


class RankingSpace:
    """Graph of reachable cooldown states after each batch of frozen confirmations."""

    def __init__(self, events):
        self.events = sorted(events, key=lambda e: (e["at"], e["identity"]))
        self.values = [contribution(e) for e in self.events]
        self.times = [e["at"] for e in self.events]
        signed_legs = [legs(e) for e in self.events]

        def conflict(i, j):
            return self.events[i]["symbol"] == self.events[j]["symbol"] or bool(signed_legs[i] & signed_legs[j])

        self.layers = []
        self.contested_times = 0
        self.multi_offer_times = 0
        previous = [()]
        for at, indices in groupby(range(len(self.events)), key=self.times.__getitem__):
            batch = tuple(indices)
            self.multi_offer_times += len(batch) > 1
            successors, edges = {}, []
            contested = False
            for origin, state in enumerate(previous):
                recent = tuple(i for i in state if self.times[i] > at - 60)
                available = [i for i in batch if not any(conflict(i, j) for j in recent)]
                pairs = [pair for pair in combinations(available, 2) if not conflict(*pair)]
                paired = {i for pair in pairs for i in pair}
                choices = pairs + [(i,) for i in available if i not in paired]
                contested |= len(choices) > 1
                for choice in choices or [()]:
                    successor = recent + choice
                    dest = successors.setdefault(successor, len(successors))
                    edges.append((origin, dest, choice))
            self.contested_times += contested
            self.layers.append((len(successors), edges))
            previous = list(successors)

    def optimize(self, numerator, denominator=None, ratio=0., minimize=False):
        """Return numerator and denominator on a path maximizing their weighted difference."""
        sign = -1 if minimize else 1
        contributions = [(v[numerator], v[denominator] if denominator else 0.) for v in self.values]
        # After a merge only the largest objective to each distinct active cooldown can matter.
        best = [(0., 0., 0.)]
        for size, edges in self.layers:
            new = [None] * size
            for origin, dest, choice in edges:
                _, p, q = best[origin]
                for i in choice:
                    a, b = contributions[i]
                    p += a
                    q += b
                candidate = (sign * (p - ratio * q), p, q)
                if new[dest] is None or candidate > new[dest]:
                    new[dest] = candidate
            best = new
        _, p, q = max(best)
        return p, q


def optimize(spaces, numerator, denominator=None, ratio=0., minimize=False):
    parts = [space.optimize(numerator, denominator, ratio, minimize) for space in spaces]
    return tuple(sum(column) for column in zip(*parts))


def ratio_ceiling(spaces, numerator, denominator):
    minimum, _ = optimize(spaces, denominator, minimize=True)
    if minimum <= 0:
        raise ValueError(f"{denominator} must be positive on every reachable ranking path")
    ratio = 0.
    while True:
        p, q = optimize(spaces, numerator, denominator, ratio)
        updated = p / q
        if isclose(updated, ratio, rel_tol=1e-13, abs_tol=1e-13):
            return {"maximum": updated, "numerator": p, "denominator": q, "minimum_denominator": minimum}
        if updated <= ratio:
            raise ValueError("Fractional ranking optimization failed to increase")
        ratio = updated


def report(spaces, days):
    wins, fills = optimize(spaces, "wins", "fills", .65)
    gain, loss = optimize(spaces, "gain", "loss", 1.5)
    maximum_fills, _ = optimize(spaces, "fills")
    return {
        "weekdays": days,
        "offers": sum(len(s.events) for s in spaces),
        "batches": sum(len(s.layers) for s in spaces),
        "multi_offer_batches": sum(s.multi_offer_times for s in spaces),
        "batches_with_a_priority_choice_on_any_path": sum(s.contested_times for s in spaces),
        "maximum_fills": int(maximum_fills),
        "maximum_fills_per_day": maximum_fills / days,
        "maximum_base_net_r": optimize(spaces, "base_net")[0],
        "maximum_stress_5_net_r": optimize(spaces, "stress_5")[0],
        "maximum_stress_15_net_r": optimize(spaces, "stress_15")[0],
        "maximum_win_rate": ratio_ceiling(spaces, "wins", "fills"),
        "maximum_profit_factor": ratio_ceiling(spaces, "gain", "loss"),
        "maximum_wins_above_65_percent_hurdle": wins - .65 * fills,
        "maximum_gain_r_above_1_5_pf_hurdle": gain - 1.5 * loss,
    }


def run(persist=True):
    summary_path = REPORT / "adaptive-replication-summary.json"
    summaries = json.loads(summary_path.read_text())
    sources = {str(summary_path): checksum(summary_path)}
    spaces, days, reports = {}, {}, {}
    for phase in FOLDS:
        if phase in ("june", "august"):
            path = REPORT / f"adaptive-{phase}-channel.json.gz"
            events = read_gz(path)["events"]
        else:
            path = OUT / f"events-{phase}.json.gz"
            events = read_gz(path)["events"]
            tape = OUT / f"ticks-{phase}.json.gz"
            sources[str(tape)] = checksum(tape)
            outcomes = read_gz(tape)["outcomes"]
            for e in events:
                e["outcomes"] = outcomes[e["identity"]]
        sources[str(path)] = checksum(path)
        selected, _ = select_events(events)
        static = {key: sum(contribution(e)[key] for e in selected) for key in FIELDS}
        phase_summary = summaries["periods"][phase]
        baseline = phase_summary["arms"]["four_frozen"]["scenarios"]
        for field, scenario, reported in (("fills", "5", "completed"), ("wins", "5", "wins"),
                                          ("base_net", "5", "net_r"), ("stress_5", "5_stress", "net_r"),
                                          ("stress_15", "15_stress", "net_r")):
            assert isclose(static[field], baseline[scenario][reported], abs_tol=1e-9)
        spaces[phase] = RankingSpace(events)
        days[phase] = len(phase_summary["dates"])
        reports[phase] = {"static": static, **report([spaces[phase]], days[phase])}
    for name, folds in (("followup", ("june", "august")), ("all_five", FOLDS)):
        reports[name] = report([spaces[p] for p in folds], sum(days[p] for p in folds))
    for name in ("ranking_bound.py", "portfolio.py"):
        sources[str((HERE / name).relative_to(HERE.parents[2]))] = checksum(HERE / name)
    receipt = {"kind": "hindsight feasibility bound, never an executable policy",
               "protocol_sha256": checksum(REPORT / "RANKING-BOUND.md"), "sources_sha256": sources, "periods": reports}
    if persist:
        atomic_json(REPORT / "ranking-bound.json", receipt)
    return receipt


if __name__ == "__main__":
    for name, r in run()["periods"].items():
        print(name, r["offers"], r["batches_with_a_priority_choice_on_any_path"],
              r["maximum_win_rate"]["maximum"], r["maximum_profit_factor"]["maximum"],
              r["maximum_stress_15_net_r"])
