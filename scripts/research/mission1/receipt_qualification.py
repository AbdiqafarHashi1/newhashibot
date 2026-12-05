"""Fixed-path concentration diagnosis of retained receipts; never a new entry backtest.

Run from any directory. Uses only Python's standard library and makes no network calls.
Deletion sensitivities retain the original sizing/admission path. They are diagnostics,
not simulated accounts with a symbol or trade removed before execution.
"""
from collections import defaultdict
from datetime import datetime, timezone
import gzip
import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / "docs/research/personal-edge-20261127/fresh-crypto-receipts.json.gz"
OUT = ROOT / "docs/research/mission1-20261202"


def grouped_net(rows, field):
    groups = defaultdict(list)
    for row in rows:
        groups[str(row[field])].append(row["net"])
    return {key: {"decisions": len(values), "net_money": math.fsum(values)}
            for key, values in sorted(groups.items())}


def exposure_intervals(rows, start, end):
    """Half-open intervals; touching close/open events do not imply overlap."""
    events = defaultdict(int)
    for row in rows:
        left, right = max(start, row["opened"]), min(end, row["closed"])
        if right > left:
            events[left] += 1
            events[right] -= 1
    active = peak = occupied = 0
    previous = start
    for at, change in sorted(events.items()):
        if active:
            occupied += at - previous
        active += change
        peak = max(peak, active)
        previous = at
    return {"maximum_simultaneous_decisions": peak,
            "time_with_any_position_pct": occupied / (end - start) * 100}


def diagnose_case(summary, rows, start, end):
    capital = summary["capital"]
    ids = [r["position_id"] for r in rows]
    if len(ids) != len(set(ids)):
        raise ValueError("DUPLICATE_DECISION_ID")
    if len(rows) != summary["closed_decisions"]:
        raise ValueError("DECISION_COUNT_MISMATCH")
    for row in rows:
        values = [row[k] for k in ("net", "opened", "closed", "entry", "initial_stop")]
        if not all(math.isfinite(x) for x in values):
            raise ValueError("NONFINITE_RECEIPT")
        if not start <= row["opened"] <= row["closed"] <= end:
            raise ValueError("DECISION_OUTSIDE_PERIOD")
        if row["entry"] == row["initial_stop"]:
            raise ValueError("ZERO_STOP_GEOMETRY")
    net = math.fsum(row["net"] for row in rows)
    if not math.isclose(capital + net, summary["ending_balance"], abs_tol=1e-7, rel_tol=0):
        raise ValueError("CASH_RECONCILIATION_FAILED")
    enriched = [dict(row, side="LONG" if row["entry"] > row["initial_stop"] else "SHORT",
                     exit_week=datetime.fromtimestamp(row["closed"] / 1000, timezone.utc)
                     .strftime("%G-W%V")) for row in rows]
    symbols = grouped_net(enriched, "symbol")
    gross_wins = math.fsum(r["net"] for r in rows if r["net"] > 0)
    wins = sorted((r["net"] for r in rows if r["net"] > 0), reverse=True)
    # Report removal of the best 1 and 3 winners, never a tuned selection.
    deletion = {str(n): {"removed_winners": min(n, len(wins)),
                        "remaining_net_money": net - math.fsum(wins[:n]),
                        "remaining_return_pct_of_start": 100 * (net - math.fsum(wins[:n])) / capital}
                for n in (1, 3)}
    leave_symbol_out = {symbol: net - group["net_money"] for symbol, group in symbols.items()}
    natural = [r for r in rows if r["reason"] != "TERMINAL_CLOSE"]
    terminal = [r for r in rows if r["reason"] == "TERMINAL_CLOSE"]
    return {"lineup": summary["lineup"], "stress": summary["stress"],
            "capital": capital, "risk_pct": summary["risk_pct"], "leverage": summary["leverage"],
            "decisions": len(rows), "net_money": net, "return_pct": net / capital * 100,
            "after_full_100_fee_money": net - 100,
            "average_hold_minutes": summary["average_hold_minutes"],
            "sampled_drawdown_pct": summary["close_sampled_drawdown_pct"],
            "symbol_contributions": symbols, "strategy_contributions": grouped_net(enriched, "strategy_id"),
            "side_contributions_inferred_from_initial_stop": grouped_net(enriched, "side"),
            "exit_week_contributions_not_monthly_returns": grouped_net(enriched, "exit_week"),
            "top_3_winners_pct_of_gross_positive_cash": 100 * math.fsum(wins[:3]) / gross_wins if gross_wins else None,
            "fixed_path_remove_best_winners": deletion,
            "fixed_path_leave_one_symbol_out_net_money": leave_symbol_out,
            "worst_leave_one_symbol_out_net_money": min(leave_symbol_out.values()) if leave_symbol_out else None,
            "naturally_closed": {"count": len(natural), "net_money": math.fsum(r["net"] for r in natural)},
            "terminal_closed": {"count": len(terminal), "net_money": math.fsum(r["net"] for r in terminal)},
            **exposure_intervals(rows, start, end)}


def audit(source):
    cases = []
    for summary in source["results"]:
        key = ":".join(str(summary[k]) for k in ("lineup", "capital", "risk_pct", "leverage", "stress"))
        cases.append(diagnose_case(summary, source["decisions"][key], source["start"], source["end_exclusive"]))
    return cases


def main():
    raw = SOURCE.read_bytes()
    source = json.loads(gzip.decompress(raw))
    cases = audit(source)
    selected = [c for c in cases if c["capital"] == 500 and c["risk_pct"] == 1 and c["leverage"] == 10]
    output = {"schema": "mission1-receipt-concentration/v1", "source": str(SOURCE.relative_to(ROOT)),
              "source_sha256": hashlib.sha256(raw).hexdigest(),
              "script_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
              "start_ms": source["start"], "end_exclusive_ms": source["end_exclusive"],
              "cases_cash_and_identity_audited": len(cases), "reported_cases": selected,
              "limitations": ["No market data download, new entries, sizing change or strategy optimization.",
                  "Deleted-trade/symbol sensitivities retain original fills and sizing; not rerun portfolio returns.",
                  "Overlapping decisions are not statistically independent observations.",
                  "Closure-week cash is not mark-to-market weekly performance or monthly performance.",
                  "Side is inferred from initial stop geometry; no provider fills were verified.",
                  "Existing sampled drawdown can understate intrabar drawdown.",
                  "The known November screen is not an untouched holdout or a sustainable-return estimate."]}
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "crypto-receipt-diagnosis.json").write_text(json.dumps(output, indent=2, allow_nan=False) + "\n")
    lines = ["# Crypto receipt concentration diagnosis", "",
             "Retained November 1–26 OHLC execution screen; $500 / 1% experimental risk / 10× leverage availability.",
             "Costs are already in receipt cash. The $100 fee sensitivity is external, not withdrawn collateral.",
             "No new entries or changed account paths were simulated. All 576 recorded cases reconcile.", "",
             "| Lineup | Cost case | Return % | Decisions | Without best 3: cash $ | Worst symbol deletion: cash $ | Short cash $ | Long cash $ |", 
             "|---|---|---:|---:|---:|---:|---:|---:|"]
    for c in selected:
        sides = c["side_contributions_inferred_from_initial_stop"]
        lines.append(f"| {c['lineup']} | {'stress' if c['stress'] else 'base'} | {c['return_pct']:.2f} | "
                     f"{c['decisions']} | {c['fixed_path_remove_best_winners']['3']['remaining_net_money']:.2f} | "
                     f"{c['worst_leave_one_symbol_out_net_money']:.2f} | {sides.get('SHORT', {}).get('net_money', 0):.2f} | "
                     f"{sides.get('LONG', {}).get('net_money', 0):.2f} |")
    lines += ["", "Deletion columns are fixed-path cash attribution, not investable counterfactual returns.",
              "A positive result here is a prioritization diagnostic, not independent qualification.",
              "Read the JSON for overlap, hold times, side/strategy/symbol attribution, terminal closure and limitations.", ""]
    (OUT / "CRYPTO-RECEIPT-DIAGNOSIS.md").write_text("\n".join(lines))
    print(json.dumps({"audited": len(cases), "reported": len(selected), "output": str(OUT.relative_to(ROOT))}))


if __name__ == "__main__":
    main()
