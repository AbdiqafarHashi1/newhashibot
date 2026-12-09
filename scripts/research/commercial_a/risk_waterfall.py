"""Risk and occupancy from actual entry receipts, keeping cap and margin stages separate."""
from collections import Counter
from statistics import mean
from reference import EVIDENCE, read_json
from scorecards import table
from transfer import NAME


def row(label, entries, terminal=None):
    totals=[e["liability"] for e in entries]
    return dict(arm=label,entries=len(entries),nominal_pct=mean(e["nominal_pct"] for e in entries),
        after_policy_and_lot_pct=mean(e["capped_pct"] for e in entries),after_margin_pct=mean(e["risk_pct"] for e in entries),
        policy_or_lot_cut_count=sum(e["nominal_pct"]>e["capped_pct"]+1e-7 for e in entries),
        further_margin_cut_count=sum(e["capped_pct"]>e["risk_pct"]+1e-7 for e in entries),
        below_nominal=sum(e["nominal_pct"]>e["risk_pct"]+1e-7 for e in entries),
        mean_stop_dollars=mean(totals),total_entry_stop_dollars=sum(totals),
        normal_or_tier_counts=dict(Counter(round(e["nominal_pct"],6) for e in entries)) if not "cushion" in label and not label.startswith("F7") else None,
        maximum_opening_notional_equity=max(e["quantity"]*e["entry"]/e["equity_before"] for e in entries),
        mean_opening_notional_equity=mean(e["quantity"]*e["entry"]/e["equity_before"] for e in entries),
        **({k:terminal[k] for k in ("mean_open_stop_fraction","mean_margin_fraction_at_10x","maximum_notional_equity",
                 "protected_hours","pending_recovery_hours","completed_recovery_hours","observed_hours","occupied_hours","locked_hours")} if terminal else {}))


if __name__=="__main__":
    data=[]
    for path in sorted((EVIDENCE/"funded").glob("*.json.gz")):
        r=read_json(path)["continuous"]
        data.append(row(path.name.split(".json")[0],r["entries"],r["terminal"]))
    for label in ("V1","guarded-V2"):
        cases=read_json(EVIDENCE/f"evaluation/{label}--base.json.gz")["cases"]
        for stage in ("PHASE_1","PHASE_2"):
            data.append(row(label+"/"+stage,[e for c in cases for e in c["entries"] if e["stage"]==stage]))
    a=read_json(EVIDENCE/("evaluation/"+NAME+"-replace-C6--base.json.gz"))["postpass"]["cushion-100"]["continuous"]
    data.append(row("F7/replace-C6/cushion/default-reserve",a["entries"],a["terminal"]))
    table("risk-waterfall.csv",data)


