"""Reconcile the legacy Gold opening-range account and bound subscriber entry by its original deadline."""
from collections import Counter
import json
from math import isclose
from pathlib import Path

from quotes import HERE, atomic_json, checksum
from session_study import REPORT, read_gz


def verify(persist=True):
    attribution = Path("docs/research/mission1-gold-20261203/orb-attribution.json")
    original = json.loads(attribution.read_text())
    cases = {}
    for case in ("base", "stress"):
        source = Path(original[case]["source"])
        assert checksum(source) == original[case]["sha256"]
        receipt = read_gz(source)
        assert receipt["archive_sha256"] == receipt["data_manifest"]["archiveSha256"]
        key = "momentum-scalper:25000"
        baskets = {b["opened_at_ms"]: b for b in receipt["closed_baskets"][key]}
        entries = [f for f in receipt["fills"][key] if f["entry"] == 0]
        assert len(baskets) == len(entries) == original[case]["account"]["independent_baskets"]
        plans = {}
        for fill in entries:
            plan = fill["entry_plan"]
            start = plan["created_at_ms"]
            expiry = plan["expires_at_ms"]
            basket = baskets[round(fill["time"] * 1000)]
            assert start <= basket["opened_at_ms"] <= expiry and basket["closed_at_ms"] >= basket["opened_at_ms"]
            assert plan["entry_model"] == "SESSION_BREAKOUT" and basket["filled_orders"] == 1
            plans[plan["opportunity_id"]] = {"created_ms": start, "entry_deadline_ms": expiry,
                "closed_ms": basket["closed_at_ms"], "basket_id": basket["basket_id"], "net_usd": basket["net"],
                "side": plan["side"], "reference": plan["reference_entry"], "stop": plan["stop"], "target": plan["target"]}
        assert len(plans) == len(baskets)
        ordered = sorted(plans.values(), key=lambda p:(p["closed_ms"],p["basket_id"]))
        gain = sum(max(0,p["net_usd"]) for p in ordered)
        loss = -sum(min(0,p["net_usd"]) for p in ordered)
        account = original[case]["account"]
        assert isclose(gain/loss, account["profit_factor"], rel_tol=1e-10)
        run = longest = 0
        for plan in ordered:
            run = run+1 if plan["net_usd"] < 0 else 0
            longest = max(run,longest)
        counts = {}
        for delay in (0,60,300,900):
            # Use the generous inclusive order deadline, even if another enclosing rule expires earlier.
            in_time = sum(p["created_ms"] + 1000*delay <= p["entry_deadline_ms"] for p in ordered)
            still_open = sum(p["created_ms"] + 1000*delay < p["closed_ms"] for p in ordered)
            counts[str(delay)] = {"within_original_deadline_upper_bound": in_time, "original_basket_still_open": still_open}
        cases[case] = {"source": str(source), "source_sha256": checksum(source), "original_dealer_archive": receipt["archive_sha256"],
                       "sessions": len(receipt["sessions"]), "wins": sum(p["net_usd"] > 0 for p in ordered),
                       "completed": len(ordered), "account_net_usd": gain-loss,"account_pf": gain/loss,
                       "max_losing_run": longest, "mean_hold_minutes": account["average_holding_minutes"],
                       "lifetimes_ms": dict(Counter(str(p["entry_deadline_ms"]-p["created_ms"]) for p in ordered)),
                       "delay_seconds": counts, "plans": plans}
    out = {"basis": "Historical account receipts. Generous deadline bound assumes immediate delivery at plan creation.",
           "code_sha256": checksum(HERE / "payoff_opening_range.py"), "attribution_sha256": checksum(attribution),
           "private_delivery_receipts": None, "cases": cases}
    if persist:
        atomic_json(REPORT / "payoff-opening-range.json",out)
    return out


if __name__ == "__main__":
    for case, r in verify()["cases"].items():
        print(case,r["wins"],r["completed"],r["account_pf"],r["lifetimes_ms"],r["delay_seconds"])
