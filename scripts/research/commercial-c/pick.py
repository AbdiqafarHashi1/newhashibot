"""Keep screening, portfolio selection and chronological review separate."""
import argparse
from itertools import combinations
import gzip
import json

from market import PERIODS
from quotes import OUT, atomic_json
from study import fingerprint


def read_trials(name):
    with gzip.open(OUT / f"{name}.json.gz") as f:
        return json.load(f)["trials"]


def discovery():
    rows = []
    for g in ("g1", "g2", "g3"):
        rows += read_trials(g + "-discovery")
    return rows


def gate(t):
    s = t["result"]
    return (s["completed"] >= 30 and (s["profit_factor"] or 0) >= 1.20 and s["expectancy_r"] > 0
            and s["stress"]["net_r"] > 0 and len(s["monthly"]) == 2
            and all(r["net_r"] > 0 for r in s["monthly"].values()))


def shortlist():
    selected = [t["candidate"] for t in discovery() if gate(t)]
    if not selected:
        raise ValueError("No discovery candidate passed; predeclare a comparator")
    atomic_json(OUT / "shortlist.json", selected)


def freeze():
    prior = {fingerprint(t["candidate"]): t for t in discovery()}
    passing, reviewed = [], []
    for t in read_trials("shortlist-selection"):
        c, s = t["candidate"], t["result"]
        d = prior[fingerprint(c)]
        values = [r["expectancy_r"] for r in d["result"]["monthly"].values()]
        eligible = s["completed"] >= 8 and s["net_r"] > 0 and s["stress"]["net_r"] > 0
        row = dict(candidate=c, discovery_trial=d["trial"], selection_trial=t["trial"],
                   worst_expectancy=min(values + [s["expectancy_r"] if s["expectancy_r"] is not None else -999]),
                   positive_periods=sum(x>0 for x in values)+(s["net_r"]>0),
                   selection_pass=eligible, completions=s["completed"]+d["result"]["completed"])
        reviewed.append(row)
        if eligible:
            passing.append(row)
    def order(r):
        return (-r["positive_periods"], -r["worst_expectancy"], -r["completions"], fingerprint(r["candidate"]))
    families = {}
    for r in sorted(passing, key=order):
        c = r["candidate"]
        families.setdefault((c["scope"],c["rule"]), r)
    retained = list(families.values())[:5]
    fallback = sorted(reviewed, key=order)[:1] if not retained else []
    arms = [r["candidate"] for r in retained + fallback]
    atomic_json(OUT / "frozen.json", arms)
    atomic_json(OUT / "freeze-record.json", dict(reviewed=reviewed, retained=retained, fallback=fallback,
        review_interval=PERIODS["review"], portfolio_policy="At most two per timestamp. Group same symbol, shared signed currency leg or same metal direction for 60 minutes. Causal quality descending, immutable ID tie break.",
        commercial_status="research comparator only, pending October and external qualification",
        portfolio_subsets=[[fingerprint(a)[:12] for a in subset] for n in range(1,len(arms)+1) for subset in combinations(arms,n)]))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("stage", choices=["shortlist", "freeze"])
    args = p.parse_args()
    (shortlist if args.stage == "shortlist" else freeze)()

