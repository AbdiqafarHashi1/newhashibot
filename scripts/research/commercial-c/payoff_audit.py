"""Reconsider every retained discovery trial under the owner's revised economic criteria."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import json
from math import isclose

from pick import gate
from quotes import HERE, OUT, atomic_json, checksum
from session_study import REPORT, read_gz
from study import fingerprint


NAIROBI = timezone(timedelta(hours=3))
MONTHS = ("2026-02", "2026-03")


def date_of(minute):
    return datetime.fromtimestamp(minute * 60, NAIROBI).date().isoformat()


def risk_path(closes):
    streak = worst = 0
    equity = peak = drawdown = 0.
    for _, _, net in sorted(closes):
        streak = streak + 1 if net < 0 else 0
        worst = max(streak, worst)
        equity += net
        peak = max(peak, equity)
        drawdown = max(drawdown, peak - equity)
    return {"longest_losing_run": worst, "max_closed_drawdown_r": drawdown}


def economy(values):
    positive = [v for v in values if v > 0]
    negative = [v for v in values if v < 0]
    gross_win, gross_loss = sum(positive), -sum(negative)
    mean_win = gross_win / len(positive) if positive else None
    mean_loss = -gross_loss / len(negative) if negative else None
    return {"completed": len(values), "wins": len(positive), "net_r": sum(values),
            "expectancy_r": sum(values) / len(values) if values else None,
            "win_rate": len(positive) / len(values) if values else None,
            "profit_factor": gross_win / gross_loss if gross_loss else None,
            "gross_gain_r": gross_win, "gross_loss_r": gross_loss,
            "mean_win_r": mean_win, "mean_loss_r": mean_loss,
            "realized_payoff_ratio": -mean_win / mean_loss if mean_win is not None and mean_loss is not None else None}


def pf_pass(metrics):
    return metrics["gross_gain_r"] > 0 and metrics["gross_gain_r"] >= 1.5 * metrics["gross_loss_r"]


def eligible(row):
    base, monthly = row["base"], row["months"]
    return (base["completed"] >= 12 and pf_pass(base) and row["stress_5"]["net_r"] > 0
            and all(monthly.get(m, {}).get("base", {}).get("completed", 0) >= 4
                    and monthly[m]["base"]["net_r"] > 0 for m in MONTHS))


def audit(persist=True):
    old_review = json.loads((OUT / "freeze-record.json").read_text())
    prior = {fingerprint(r["candidate"]): "frozen" if r in old_review["retained"] else
             ("duplicate_after_selection" if r["selection_pass"] else "failed_september_economics_or_sample")
             for r in old_review["reviewed"]}
    paths = [OUT / f"g{i}-discovery.json.gz" for i in (1, 2, 3)] + sorted(REPORT.glob("*-discovery.json.gz"))
    results, pins = [], {}
    for path in paths:
        original = path.parent == OUT
        pins[str(path)] = checksum(path)
        for trial in read_gz(path)["trials"]:
            cfg, r = trial["candidate"], trial["result"]
            base, stress, closed, stress_closes = [], [], [], []
            by_month = defaultdict(lambda: [[], []])
            if original:
                for i, (at, symbol, side, state, net, exit_at, stress_state, stress_net) in enumerate(r["tape"]):
                    month = date_of(at)[:7]
                    if net is not None:
                        base.append(net)
                        by_month[month][0].append(net)
                        closed.append((exit_at, (at, symbol, side, i), net))
                    if stress_net is not None:
                        stress.append(stress_net)
                        by_month[month][1].append(stress_net)
            else:
                ids = set(r["selected_ids"])
                for e in r["events"]:
                    if e["identity"] not in ids:
                        continue
                    for j, (scenario, stream, risk) in enumerate((("5", base, closed), ("5_stress", stress, stress_closes))):
                        o = e["outcomes"][scenario]
                        if "net_r" in o:
                            stream.append(o["net_r"])
                            by_month[e["day"][:7]][j].append(o["net_r"])
                            risk.append((o["exit_at"], e["identity"], o["net_r"]))
            b, s = economy(base), economy(stress)
            assert b["completed"] == r["completed"] and isclose(b["net_r"], r["net_r"], abs_tol=1e-8)
            old_stress = r["stress"] if original else r["scenarios"]["5_stress"]
            assert s["completed"] == old_stress["completed"] and isclose(s["net_r"], old_stress["net_r"], abs_tol=1e-8)
            scope = cfg.get("scope", "gold" if path.name.startswith("premium") else "fx")
            rule = cfg["rule"]
            control = bool(cfg.get("control")) or (not original and rule in
                        ("three_gold", "opposite", "opposite_flow", "shifted_clock", "usd_only", "price_only", "lagged", "continuation"))
            family = (scope, rule) if original else (path.stem.split("-discovery")[0], scope, rule)
            history = prior.get(fingerprint(cfg), "failed_original_discovery_economics_or_sample") if original else "continuation_discovery"
            if original:
                assert gate(trial) == (fingerprint(cfg) in prior)
            row = {"source": str(path), "trial": trial["trial"], "definition_id": fingerprint(cfg)[:12],
                   "candidate": cfg, "family": list(family), "original_screen": history, "diagnostic_control": control,
                   "original_screen_used_win_rate": False, "base": {**b, **risk_path(closed)}, "stress_5": s,
                   "stress_risk": None if original else risk_path(stress_closes),
                   "months": {m: {"base": economy(v[0]), "stress_5": economy(v[1])} for m, v in by_month.items()}}
            row["economically_eligible"] = eligible(row)
            results.append(row)
    assert len({r["trial"] for r in results}) == len(results) == 289
    def order(row):
        values = [row["months"][m]["stress_5"] for m in MONTHS]
        return (-sum(v["net_r"] > 0 for v in values),
                -min(v["expectancy_r"] if v["expectancy_r"] is not None else float("-inf") for v in values),
                -row["base"]["completed"], row["trial"])
    nominations = {}
    for row in sorted((r for r in results if r["economically_eligible"] and not r["diagnostic_control"]), key=order):
        nominations.setdefault(tuple(row["family"]), row["trial"])
    result = {"protocol": checksum(REPORT / "PAYOFF-PROTOCOL.md"), "code": checksum(HERE / "payoff_audit.py"),
              "sources": pins, "trial_count": len(results), "eligible": sum(r["economically_eligible"] for r in results),
              "original_disposition_of_eligible": dict(Counter(r["original_screen"] for r in results if r["economically_eligible"])),
              "nominated_trials": list(nominations.values()), "rows": results}
    if persist:
        atomic_json(REPORT / "payoff-audit.json", result)
    return result


if __name__ == "__main__":
    out = audit()
    print(out["trial_count"], out["eligible"], out["original_disposition_of_eligible"])
    for r in out["rows"]:
        if r["trial"] in out["nominated_trials"]:
            print(r["family"], r["definition_id"], r["candidate"], r["base"]["wins"], r["base"]["completed"],
                  r["base"]["profit_factor"], r["base"]["longest_losing_run"], r["original_screen"])
