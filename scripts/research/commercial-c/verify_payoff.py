"""Verify the archival audit, held pricing identities, subset freeze and payoff reports offline."""
import json
from math import isclose
from pathlib import Path

from payoff_audit import audit
from payoff_inputs import BLOCKS
from payoff_native import grade as grade_native
from payoff_opening_range import verify as verify_opening_range
from payoff_portfolio import freeze, grade
from payoff_static import run as evaluate_static
from quotes import checksum
from session_study import REPORT, read_gz


def verify():
    def saved(name):
        return json.loads((REPORT / name).read_text())

    audit_result = audit(persist=False)
    assert audit_result == saved("payoff-audit.json")
    decision, matrix = freeze(persist=False)
    assert matrix == read_gz(REPORT / "payoff-subsets.json.gz")
    assert decision == saved("payoff-freeze.json")
    historical = evaluate_static(persist=False)
    assert historical == saved("payoff-static.json") and historical["subsets"] == 15
    repl = grade(persist=False)
    assert repl == saved("payoff-replication.json")
    native = grade_native(persist=False)
    assert native == saved("payoff-native.json")
    opening = verify_opening_range(persist=False)
    assert opening == saved("payoff-opening-range.json")
    assert all(c["delay_seconds"]["300"]["within_original_deadline_upper_bound"] == 0 for c in opening["cases"].values())

    original = {r["definition_id"]: r for r in audit_result["rows"] if r["trial"] in audit_result["nominated_trials"]}
    discoveries = read_gz(REPORT / "payoff-discovery-paths.json.gz")["events"]
    for key, row in original.items():
        if row["candidate"].get("scope") != "silver":
            continue
        for scenario, source in (("5", "base"), ("5_stress", "stress_5")):
            values = [e["outcomes"][scenario]["net_r"] for e in discoveries
                      if e["key"] == key and "net_r" in e["outcomes"][scenario]]
            assert len(values) == row[source]["completed"] and isclose(sum(values), row[source]["net_r"], abs_tol=1e-8)

    checked = 0
    for phase, (month, start, end) in BLOCKS.items():
        dealers = saved(f"payoff-{phase}-inputs.json")
        assert dealers["scoring_utc"] == [start, end] and all(r["month"] == month for r in dealers["symbols"].values())
        for filename in (f"payoff-{phase}-paths.json.gz", f"payoff-native-{phase}-paths.json.gz"):
            r = read_gz(REPORT / filename)
            assert len({e["identity"] for e in r["events"]}) == len(r["events"])
            assert all(start <= e["day"] < end and set(e["outcomes"]) == {"0","5","15","5_stress","15_stress"} for e in r["events"])
            for e in r["events"]:
                for delay in ("0", "5", "15", "5_stress", "15_stress"):
                    outcome = e["outcomes"][delay]
                    if "net_r" in outcome:
                        assert outcome["first_quote_ms"] >= (e["at"] + int(delay.split("_")[0])) * 60000
                        assert outcome["exit_time_bounds_ms"][0] == outcome["exit_time_bounds_ms"][1]
                        assert outcome["first_quote_ms"] <= outcome["exit_time_bounds_ms"][0]
            checked += len(r["events"])
        assert checksum(REPORT / f"payoff-{phase}-paths.json.gz") == repl["source_hashes"][phase]
    for path, digest in native["sources_sha256"].items():
        assert checksum(Path(path)) == digest
    return len(audit_result["rows"]), len(matrix), checked
