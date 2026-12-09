"""Reproduce the bounded development screen, including interrupted and completed checkpoints."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from campaign import DEFAULT_PLAN, screen
from data import read_json


def demonstrate(store):
    plan = read_json(DEFAULT_PLAN)
    rounds = [screen(plan, store, limit=1), screen(plan, store), screen(plan, store)]
    end = rounds[-1]
    manifest = read_json(store / "plans" / (end["plan"] + ".json"))
    cases = []
    calendar = None
    for decision in dict((r["trial"], r) for r in end["results"]).values():
        row = read_json(store / "runs" / (decision["trial"] + ".json"))
        result = dict(row["result"])
        days = result.pop("proposals_by_nairobi_date")
        if calendar is not None and calendar != days:
            raise ValueError("Frozen-entry trials returned different proposal dates")
        calendar = days
        cases.append(dict(trial=row["trial"], candidate=row["candidate"], stage4=decision["stage4"], **result))
    return dict(plan=end["plan"], context=manifest["context"], purpose=plan["purpose"],
                mechanisms=end["mechanisms"], requested=end["requested"], unique=end["unique"],
                checkpoints=[dict(executed=r["executed"], reused=r["reused"], pending=len(r["pending"])) for r in rounds],
                calendar_scope="Nairobi proposal dates. May 1 and August 1 are partial local dates. These are not delivery receipts.",
                proposals_by_nairobi_date=calendar, trials=cases)


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        print(json.dumps(demonstrate(Path(directory)), indent=2))
