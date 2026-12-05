"""Attribute retained Gold breakout P&L by session without rerunning the account."""
from datetime import datetime
import gzip
import hashlib
import json
import math
from pathlib import Path


RESEARCH = Path("docs/research")
SOURCE = RESEARCH / "strategy-recovery-20261127"
OUTPUT = RESEARCH / "mission1-gold-20261203" / "orb-attribution.json"


def epoch_ms(value):
    return int(datetime.fromisoformat(value).timestamp() * 1000)


def attribute(filename):
    archive = (SOURCE / filename).read_bytes()
    report = json.loads(gzip.decompress(archive))
    receipts, = report["closed_baskets"].values()
    account, = report["results"]
    assert len({trade["basket_id"] for trade in receipts}) == len(receipts)
    sessions = []
    assigned = set()
    for session in report["sessions"]:
        start = epoch_ms(session["start"])
        end = epoch_ms(session["end_exclusive"])
        trades = [trade for trade in receipts if start <= trade["opened_at_ms"] < end]
        assert all(trade["closed_at_ms"] <= end for trade in trades)
        assert assigned.isdisjoint(trade["basket_id"] for trade in trades)
        assigned.update(trade["basket_id"] for trade in trades)
        sessions.append({
            "start": session["start"],
            "baskets": len(trades),
            "net": sum(trade["net"] for trade in trades),
        })
    assert len(assigned) == len(receipts) == account["independent_baskets"]
    net = sum(session["net"] for session in sessions)
    assert math.isclose(net, account["final_equity"] - account["capital"], abs_tol=1e-7)

    ranked = sorted(sessions, key=lambda session: session["net"], reverse=True)
    trade_ranked = sorted(receipts, key=lambda trade: trade["net"], reverse=True)
    halves = (sessions[:len(sessions) // 2], sessions[len(sessions) // 2:])
    return {
        "source": str(SOURCE / filename),
        "sha256": hashlib.sha256(archive).hexdigest(),
        "account": account,
        "sessions": sessions,
        "n_profitable_sessions": sum(session["net"] > 0 for session in sessions),
        "net": net,
        "net_without_best_session": net - ranked[0]["net"],
        "net_without_best_two_sessions": net - sum(row["net"] for row in ranked[:2]),
        "net_without_best_basket": net - trade_ranked[0]["net"],
        "best_session": ranked[0],
        "worst_session": ranked[-1],
        "half_net": [sum(row["net"] for row in half) for half in halves],
    }


def main():
    summary = {
        "classification": "Retained fixed-path P&L attribution, with no account replay or optimization",
        "base": attribute("orb-runtime-receipts.json.gz"),
        "stress": attribute("orb-stress-receipts.json.gz"),
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    main()
