"""Measure the retrospective upper bound from picking one finished policy at purchase."""
import gzip
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT/"docs/research/crypto-prop-evaluation-20261210"
DAY = 86400


def read(path):
    with (gzip.open(path, "rt") if path.suffix == ".gz" else path.open()) as f:
        return json.load(f)


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def swing_cases(packet):
    inherited = packet["inherited_monthly"]
    older = []
    if inherited:
        path = ROOT/inherited["path"]
        if sha(path) != inherited["sha256"]:
            raise ValueError("Inherited monthly case file changed")
        older = read(path)["cases"]
    return [*older, *packet["new_cases"]]


def measure():
    result = {}
    for window in ("benchmark","prior"):
        fingerprints, options = {}, {}
        for cost in ("base","combined"):
            options[cost] = {}
            for arm in ("guarded","shock-route","swing-only","swing-added","budget-50","budget-100"):
                budget = arm.startswith("budget-")
                name = (f"budget-{window}-{arm.split('-')[1]}-{cost}" if budget else f"swing-{window}-{arm}-{cost}")
                path = OUT/(name+".json.gz")
                row = read(path)
                fingerprints[path.name] = sha(path)
                if arm == "guarded":
                    rotating = row["cohorts"]["rotating"]
                cases = row["cases"] if budget else swing_cases(row)
                by_start = {r["start"]: r for r in cases}
                options[cost][arm] = {t for t in rotating if len(by_start[t]["phases"]) == 2
                                      and by_start[t]["phases"][1]["passed_at"] <= t+30*DAY}
        receipts = []
        for t in rotating:
            fast = {c: sorted(label for label, dates in choices.items() if t in dates)
                    for c, choices in options.items()}
            receipts.append(dict(start=t, **fast, both=sorted(set(fast["base"])&set(fast["combined"]))))
        result[window] = dict(total=len(rotating), source_sha256=fingerprints, cases=receipts,
                              upper_bound={k:sum(bool(r[k]) for r in receipts) for k in ("base","combined","both")})
    return result


if __name__ == "__main__":
    result = measure()
    (OUT/"purchase-coverage.json").write_text(json.dumps(result, sort_keys=True, indent=2)+"\n")
    for window, row in result.items():
        print(window, row["total"], row["upper_bound"])
