"""Exact source-receipt verification and fixed-admission risk attribution."""
from collections import Counter, defaultdict
from statistics import mean, median

from reference import CAPITAL, CONTROL, DAY, EVIDENCE, GUARDED, atomic_json, receipt


def positions(case):
    executions = defaultdict(list)
    for t in case["trades"]:
        executions[t["stage"],t["opened"],t["symbol"]].append(t)
    observed = {(p["stage"],p["opened"],p["symbol"]):p for p in case["v2_audit"]["positions"]}
    rows = []
    for e in case["entries"]:
        key = e["stage"], e["at"], e["symbol"]
        if key not in observed:  # Open inventory is separately counted by the path.
            continue
        fills, p = executions[key], observed[key]
        if abs(sum(t["quantity"] for t in fills)-e["quantity"]) > max(1e-8, e["quantity"]*1e-10):
            raise ValueError("Closed position legs do not reconcile")
        side, stop, price, qty = e["side"], e["stop"], e["entry"], e["quantity"]
        stop_fill = stop*(1-side*.0005)
        liability = qty*(side*(price-stop_fill)+.0006*(price+stop_fill))
        net = sum(t["net"] for t in fills)
        fees, slip, funding = [sum(t[k] for t in fills) for k in ("fees","slippage","funding")]
        rows.append(dict(stage=e["stage"],engine=e["engine"],opened=e["at"],closed=p["closed"],
                         risk_pct=e["risk_pct"],liability=liability,net_r=net/liability,
                         gross_r=(net+fees+slip-funding)/liability,net=net,fees=fees,slip=slip,funding=funding,
                         notional=price*qty,entry_equity=liability/(e["risk_pct"]/100),
                         hours=(p["closed"]-e["at"])/3600,mfe=p["mfe"],mae=p["mae"]))
    return rows


def describe(rows):
    if not rows:
        return {"closed":0}
    nr = [r["net_r"] for r in rows]
    return dict(closed=len(rows), avg_risk_pct=mean(r["risk_pct"] for r in rows),
                risk_pct_counts=Counter(round(r["risk_pct"],5) for r in rows),
                fees=sum(r["fees"] for r in rows),slippage=sum(r["slip"] for r in rows),
                funding=sum(r["funding"] for r in rows),net_r=sum(nr),gross_r=sum(r["gross_r"] for r in rows),
                expectancy_r=mean(nr), win_rate=mean(v>0 for v in nr),
                pf=sum(max(0,x) for x in nr)/-sum(min(0,x) for x in nr) if min(nr)<0 else None,
                mean_hours=mean(r["hours"] for r in rows), mean_mfe_geometry_r=mean(r["mfe"] for r in rows),
                mean_mae_geometry_r=mean(r["mae"] for r in rows),mean_stop_dollars=mean(r["liability"] for r in rows),
                mean_opening_notional_pct=mean(100*r["notional"]/r["entry_equity"] for r in rows),
                fixed_pct_point_sum={str(risk):sum(nr)*risk for risk in (.25,.55,.75,1.,1.45,1.65)},
                by_engine={e:{"closed":len(rs),"net_r":sum(r["net_r"] for r in rs)}
                           for e in sorted({r["engine"] for r in rows}) if (rs:=[r for r in rows if r["engine"]==e])})


def main():
    source = receipt()["results"]
    output = {}
    for name in (CONTROL,GUARDED):
        arm = source[name]
        rows = [(len(c["phases"])==2,r) for c in arm["evaluation"] for r in positions(c)]
        continuous = positions(arm["continuous"])
        output[name] = dict(
            eval={stage:{label:describe([r for passed,r in rows if r["stage"]==stage and (wanted is None or passed==wanted)])
                         for label,wanted in [("all",None),("both_passed",True),("other",False)]}
                  for stage in ["PHASE_1","PHASE_2"]},
            continuous=describe(continuous),counters=arm["continuous"]["counters"],
            standalone_funded=describe([r for c in arm["funded"] for r in positions(c)]),
            counts=dict(eligible=len(arm["evaluation"]),phase1=sum(bool(c["phases"]) for c in arm["evaluation"]),
                        full=sum(len(c["phases"])==2 for c in arm["evaluation"])),
            historical_summary=arm["summary"])
    atomic_json(EVIDENCE/"fixed-ledger.json",output)
    print({s:v["all"]["avg_risk_pct"] for s,v in output[CONTROL]["eval"].items()})
    print({k:output[CONTROL]["continuous"][k] for k in ("closed","avg_risk_pct","net_r","expectancy_r")})


if __name__ == "__main__":
    main()

