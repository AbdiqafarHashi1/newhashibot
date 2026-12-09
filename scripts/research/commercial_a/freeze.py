"""Nominate rules using only previously persisted 2025 development outcomes."""
import gzip
import json
from pathlib import Path

from inputs import EVIDENCE, atomic_json
from data import checksum, read_json


def main():
    paths=[EVIDENCE/f"g{i}-train.json.gz" for i in (1,2,3)]
    rows=[r for p in paths for r in read_json(p)["rows"] if r["development_gate"]]
    rows.sort(key=lambda r:(-min(r["result"]["halves"]),-r["result"]["profit_factor"],r["candidate"]["id"]))
    chosen={}
    for row in rows:
        chosen.setdefault(row["candidate"]["family"],row)
    nominees=list(chosen.values())[:3]
    freeze=dict(selection="positive adverse R; both purged 2025 folds positive; rank by weaker-fold mean R, then PF and id",
                candidates=[r["candidate"] for r in nominees],trial_ids=[r["trial"] for r in nominees],
                implementation={p.name:checksum(p) for p in (Path(__file__).parent/name for name in
                    ("signals.py","generations.py","third.py","screen.py","freeze.py","accounts.py"))},
                receipts={p.name:checksum(p) for p in paths},
                objectives=dict(internal="base and adverse net R positive in the embargoed 2026 window",
                    product="at least 14/20 eventual, at least 11/20 by day 30, no modeled firm breach, protective cushion under stress",
                    funded="secure 5% of initial capital, lock before eligibility, survive and repeat on continuous equity"),
                evaluation_design=["V1", "guarded V2", "standalone", "add after incumbents", "rank sleeve first",
                    "replace C6", "one-slot add (first nominee)", "nominees jointly only if individually supportable"],
                scored_validation=False,independent_confirmation="Mission F only, no sealed data requested")
    target=EVIDENCE/"internal-freeze.json"
    if target.exists() and read_json(target)!=freeze:
        raise ValueError("Refusing to replace an existing candidate freeze")
    atomic_json(target,freeze)
    print([c["id"] for c in freeze["candidates"]])


if __name__=="__main__":
    main()

