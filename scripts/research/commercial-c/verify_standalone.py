"""Reconcile frozen standalone research, code pins, publication clocks and cash outcomes offline."""
from functools import lru_cache
import hashlib
import json
from math import isclose
from pathlib import Path
import subprocess

from aud_transfer import grade as aud_grade
from currency_momentum import grade as currency_grade
from directional_screen import grade as directional_grade
from petroleum_sources import OIL_YEARS
from petroleum_study import grade as petroleum_grade
from real_yield_study import grade as yield_grade
from session_study import SCENARIOS, read_gz
from standalone_sources import REPORT
from standalone_study import METHODS, reports
from quotes import HERE, checksum


def revision_for(path):
    if path.name.startswith(("aud_transfer-", "directional-")):
        return "fb890a5"
    if "-momentum-" in path.name:
        return "4b0737b"
    if "-yield-" in path.name or any(path.name.startswith(phase) for phase in OIL_YEARS):
        return "7e86969"
    if any("-" + method + "-" in path.name for method in ("options", "petroleum", "sterling")):
        return "48f747f"
    return "75de8c8"


@lru_cache(maxsize=None)
def source_code_hash(revision, name):
    local = (HERE / name).relative_to(Path.cwd())
    data = subprocess.check_output(["git", "show", f"{revision}:{local}"])
    return hashlib.sha256(data).hexdigest()


def verify_paths():
    confirmations = filled = 0
    files = sorted(REPORT.glob("*-paths.json.gz"))
    for path in files:
        ledger = read_gz(path)
        for source, expected in ledger["source_hashes"].items():
            file = Path(source)
            if checksum(file) != expected:
                # Check the exact protocol used at pricing and its current substantive contents.
                assert file.suffix == ".md", source
                historical = subprocess.check_output(["git", "show", f"{revision_for(path)}:{source}"])
                assert hashlib.sha256(historical).hexdigest() == expected, source
                assert historical.rstrip(b"\n") == file.read_bytes().rstrip(b"\n"), source
        for code, expected in ledger["code"].items():
            assert source_code_hash(revision_for(path), code) == expected, (path.name, code)
        seen = set()
        for name, events in ledger["arms"].items():
            for e in events:
                confirmations += 1
                side, risk, ref, at = e["side"], e["risk"], e["entry"], e["at"]
                assert e["identity"] not in seen and e["key"] == name and e["day"] in ledger["dates"]
                seen.add(e["identity"])
                assert side in (-1, 1) and risk > 0 and e["watch"] < at
                assert isclose(e["stop"], ref - side*risk) and isclose(e["target_price"], ref + side*risk*e["target"])
                f = e["features"]
                if "latest_publication_ms" in f:
                    assert f["latest_publication_ms"] <= e["watch"] * 60000
                if "embargo_session" in f:
                    assert f["baseline_day"] < f["settlement_day"] < f["embargo_session"] <= e["day"]
                if "vintage" in f:
                    assert f["vintage"] < e["day"]
                if "editions" in f:
                    assert f["editions"] == sorted(f["editions"]) and len(f["editions"]) == 7 and f["editions"][-1] == e["day"]
                assert set(e["outcomes"]) == {k for k, _, _ in SCENARIOS}
                for k, delay, stress in SCENARIOS:
                    out = e["outcomes"][k]
                    if "net_r" not in out:
                        assert out["state"] not in ("target", "time", "stop")
                        continue
                    filled += 1
                    assert out["state"] in ("target", "time", "stop") and out["first_quote_ms"] // 60000 == at + delay
                    lo, hi = out["exit_time_bounds_ms"]
                    assert out["first_quote_ms"] <= lo == hi < (at+e["hold"]+1)*60000
                    close = out["exit_before_slip"]
                    slip = (.05 if stress else .02) if e["symbol"] == "XAUUSD" else close*(1.5 if stress else .5)/10000
                    value = (side*(close - out["entry"]) - slip - out["commission_quote"] - out["financing_quote"]) / risk
                    assert isclose(value, out["net_r"], abs_tol=1e-10), e["identity"]
    return len(files), confirmations, filled


def verify():
    summaries = {
        "standalone-results.json": reports(("autumn", "winter"), METHODS, persist=False),
        "followup-results.json": petroleum_grade(persist=False),
        "oil-transfer-results.json": petroleum_grade(persist=False, oil_transfer=True),
        "yield-results.json": yield_grade(persist=False),
        "momentum-results.json": currency_grade(persist=False),
        "aud-transfer-results.json": aud_grade(persist=False),
        "directional-feasibility-results.json": directional_grade("feasibility", persist=False),
    }
    if any(summaries["directional-feasibility-results.json"]["validates"].values()):
        summaries["directional-validation-results.json"] = directional_grade("validation", persist=False)
    for filename, result in summaries.items():
        assert result == json.loads((REPORT / filename).read_text()), filename
    paths, arms, cases = verify_paths()
    print(f"Verified {len(summaries)} scorecards, {paths} path files, {arms} primary/control confirmations and {cases} settled delay cases.")


if __name__ == "__main__":
    verify()
