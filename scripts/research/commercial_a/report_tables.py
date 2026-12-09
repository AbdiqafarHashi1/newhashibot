"""Complete trial index, phase routing, strategy correlation and full frozen trade ledgers."""
from collections import Counter
from pathlib import Path
from statistics import mean, median
import numpy as np
import pandas as pd

from inputs import EVIDENCE
from reference import CONTROL, GUARDED, FIRST, CUT, DAY, HOUR, atomic_json, packed, read_json
from scorecards import table, snapshot
from signals import Features, TRAIN, VALID
from third import install
from screen import outcomes
from transfer import NAME

FAMILIES = {
    "Absolute directional momentum control": "absolute",
    "Delayed asset-specific repricing": "residual residual_pullback quiet_repricing",
    "Cross-sectional leadership": "rotation dispersion_break sector_dispersion",
    "Perpetual premium convergence": "basis_revert premium_unwind discount_repair",
    "Funding-conditioned unwinds": "funding_fade funding_continuation",
    "Information diffusion after a jump": "jump_accept shock_acceleration",
    "Exhaustion of a localized price shock": "jump_fail peer_jump_fail idiosyncratic_exhaustion",
    "Persistence in liquid contracts": "liquid_continue",
    "Reversal in relatively illiquid contracts": "thin_revert",
    "Defended structural breakout": "retest",
    "Failed structural breakout": "failed_break slow_trend_rejection",
    "Adjustment to market breadth": "breadth_divergence breadth_repair",
    "Directional taker order flow": "flow_continue relative_flow inventory_release",
    "Absorption of aggressive orders": "absorb flow_exhaustion volume_climax",
    "Reversion to turnover-weighted value": "vwap_revert",
    "Expansion after volatility contraction": "compression_release",
    "Market-wide liquidation reversal": "systemic_flush",
    "Delayed response to index prices": "index_leads",
    "Weekend inventory adjustment": "weekend_inventory",
    "Timed alternating null": "scheduled_null",
}


def catalogue():
    mapping = {f:k for k, families in FAMILIES.items() for f in families.split()}
    rows = []
    for g in (1, 2, 3):
        for trial in read_json(EVIDENCE/f"g{g}-train.json.gz")["rows"]:
            c, r = trial["candidate"], trial["result"]
            row = dict(generation=g, mechanism=mapping[c["family"]], **c,
                       development_gate=trial["development_gate"], trial_sha256=trial["trial"])
            row.update({k:r[k] for k in ("raw","completed","net_r","expectancy_r","profit_factor","gross_r","mfe","mae",
                                         "time_mfe_hours","mean_giveback_net_r","mean_hours","wins","fees_r","funding_r","slippage_r")})
            row.update(half1=r["halves"][0],half2=r["halves"][1],adverse_net_r=r["adverse"]["net_r"])
            rows.append(row)
    if {r["family"] for r in rows} != set(mapping):
        raise ValueError("Unclassified family")
    table("trial-register.csv",rows)
    return dict(configurations=len(rows),families=len(mapping),economic_hypotheses_excluding_controls=len(FAMILIES)-2,
                controls=["absolute","scheduled_null"],per_family_entries=2,entry_definitions=len(mapping)*2,
                exits=3,gate_passes=sum(r["development_gate"] for r in rows),zero_raw=sum(r["raw"]==0 for r in rows),
                zero_closed=sum(r["completed"]==0 for r in rows),nominees=3,internally_positive=1,independent=0)


def routing():
    rows=[]
    for path in sorted((EVIDENCE/"transfer").glob("*--eval-*")):
        study=read_json(path)
        window,arm,stress=path.name.removesuffix(".json.gz").split("--")
        for block in ("all_starts","train","internal"):
            if block not in study:continue
            s=study[block]
            row=dict(window=window,arm=arm,stress=stress,block=block,
                     **{k:v for k,v in s.items() if k not in ("curve","failures")})
            row.update({f"by_{d}":v for d,v in s["curve"].items()})
            row.update({f"by_{d}_pct":100*v/s["total"] for d,v in s["curve"].items()})
            row.update(internal_stops=s["failures"].get("STATIC_GUARD",0),firm_flags=sum(
                       s["failures"].get(k,0) for k in ("DAILY_LOSS","STATIC_LOSS")))
            if block=="all_starts":
                row.update(max_sync_dd_pct=max(c["synchronized_dd_pct"] for c in study["cases"]),
                           max_bound_dd_pct=max(c["bounds_drawdown_pct"] for c in study["cases"]),
                           bound_only_flags=sum(c["bound_only_failure"] for c in study["cases"]))
            rows.append(row)
    table("routing-scorecards.csv",rows)


def frozen_trades():
    install()
    candidates=read_json(EVIDENCE/"internal-freeze.json")["candidates"]
    rows=[]
    for label,(start,middle,end) in (("2025",(TRAIN[0],1751328000,TRAIN[1])),
                                     ("2026",(VALID[0],1777593600,VALID[1]))):
        ft=Features(end)
        for c in candidates:
            for scenario in (False,True):
                for half,(a,b) in enumerate(((start,middle),(middle,end))):
                    lo=a+72*HOUR if half or label=="2026" else a
                    frame,_=outcomes(ft,c,lo,b,scenario)
                    frame["opportunity_at"]=frame.entry_at-HOUR*int(scenario)
                    frame["candidate"]=c["id"]
                    frame["block"]=label
                    frame["scenario"]="adverse" if scenario else "base"
                    rows.extend(frame.to_dict(orient="records"))
    packed(EVIDENCE/"frozen-trades.json.gz",dict(trades=rows,unit="UTC seconds and R per modeled entry liability"))


def correlated_returns():
    src=read_json(EVIDENCE/("evaluation/"+NAME+"-replace-C6--base.json.gz"))["postpass"]["cushion-100"]["continuous"]
    idx={(e["at"],e["symbol"]):e["liability"] for e in src["entries"]}
    f=pd.DataFrame(src["positions"])
    f["r"]=[p.net/idx[p.opened,p.symbol] for p in f.itertuples()]
    f["week"]=(f.closed-FIRST)//(7*DAY)
    pnl=f.pivot_table(index="week",columns="engine",values="r",aggfunc="sum",fill_value=0).reindex(
        range(1+(CUT-FIRST-1)//(7*DAY)),fill_value=0)
    coins=f.groupby("symbol").r.sum()
    controls=read_json(EVIDENCE/"funded/F0.json.gz")["continuous"]
    e={(r["at"],r["symbol"]):r["liability"] for r in controls["entries"]}
    c=pd.DataFrame(controls["positions"])
    inc=c.groupby((c.closed-FIRST)//(7*DAY)).apply(lambda g:sum(p.net/e[p.opened,p.symbol] for p in g.itertuples()))
    pnl["F0_all"]=inc.reindex(pnl.index,fill_value=0.)
    return dict(weeks=len(pnl),method="one continuous account per arm, week of close, untraded weeks zero; shared calendar",
                weekly_net_r_correlation=pnl.corr().to_dict(),by_symbol_net_r=coins.to_dict(),
                by_engine_net_r=f.groupby("engine").r.sum().to_dict(),by_engine_positions=f.engine.value_counts().to_dict())


def comparisons():
    funded=[]
    timing=[]
    for path in sorted((EVIDENCE/"journey").glob("*.json.gz")):
        d=read_json(path)
        for group,purchases in d["journeys"].items():
            for begin,finish in (("purchase","phase1_at"),("phase1_at","phase2_at"),("purchase","phase2_at"),
                                 ("phase2_at","target_5_total_at"),("phase2_at","cycle_5_secured_at"),
                                 ("phase2_at","eligible_or_paid_at"),("phase2_at","first_cash_at"),("purchase","first_cash_at")):
                durations=[(r[finish]-r[begin])/DAY for r in purchases if r.get(begin) is not None and r.get(finish) is not None]
                timing.append(dict(funded=path.name.removesuffix(".json.gz"),evaluation=group,from_state=begin,to_state=finish,
                        original_purchases=len(purchases),from_observed=sum(r.get(begin) is not None for r in purchases),
                        completed_by_cut=len(durations),percentage_of_purchases=100*len(durations)/len(purchases),
                        conditional_median_days=median(durations) if durations else None))
        groups={k:[str(r["phase2_at"]) for r in data if r["funded"]] for k,data in d["journeys"].items()}
        groups["independent"]=list(d["independent"])
        for name,keys in groups.items():
            paths=[(d["independent"] if name=="independent" else d["postpass"])[k] for k in keys]
            for days in (30,60,90):
                s=[snapshot(p,days) for p in paths]
                complete=[v for v,observed in s if observed]
                hits=[(v["first_5pct_total"]-p["start"])/DAY for (v,_),p in zip(s,paths) if v["first_5pct_total"] is not None]
                admitted=sum(r["admitted"] for r in complete)
                total_hours=sum(r["observed_hours"] for r in complete)
                funded.append(dict(arm=path.name.removesuffix(".json.gz"),origin=name,days=days,starts=len(paths),
                    censor=len(paths)-len(complete),cum5_seen=len(hits),cum5_pct_all=100*len(hits)/len(paths),
                    median_time_to_5_days=median(hits) if hits else None,
                    secured5_paths=sum(bool(r["first_5pct_cycle"]) for r,_ in s),payers_seen=sum(r["payouts"]>0 for r,_ in s),
                    repeat_seen=sum(r["payouts"]>1 for r,_ in s),live_at_horizon=sum(not r["stopped"] for r in complete),
                    mean_pct=mean(r["trading_return_pct"] for r in complete),mean_net_r=mean(r["net_r_closed"] for r in complete),
                    raw=sum(r["raw"] for r in complete),confirmed=sum(r["confirmed"] for r in complete),admitted=admitted,
                    rejected=sum(r["rejected"] for r in complete),debits=sum(r["gross_debit"] for r,_ in s),
                    modeled_cash=sum(r["net_cash"] for r,_ in s),mean_effective_risk_pct=sum(
                        r["admitted"]*(r["mean_effective_risk_pct"] or 0) for r in complete)/max(admitted,1),
                    protected_hours=sum(r["protected_hours"] for r in complete),locked_hours=sum(r["locked_hours"] for r in complete),
                    observed_hours=total_hours,max_sync_dd_pct=max(r["synchronized_dd_pct"] for r in complete),
                    minimum_cushion=min(r["minimum_floor_cushion"] for r in complete),internal_stops=sum(r["internal_stop"] for r in complete),
                    firm_flags=sum(r["firm_flag"] for r in complete),margin_fraction=sum(
                        r["observed_hours"]*r["mean_margin_fraction_at_10x"] for r in complete)/total_hours))
    table("journey-horizons.csv",funded)
    table("journey-latencies.csv",timing)
    paired=[]
    for short in ("F0","F1-eval-entries-funded-size","F2-continue-phase2-risk"):
        d=read_json(EVIDENCE/f"funded/{short}.json.gz")
        for origin in (CONTROL,GUARDED):
            for field in ("prepass","postpass","staggered"):
                selected=[p for p in d[field] if field=="staggered" or any(s["arm"]==origin for s in p["origins"])]
                vals=[snapshot(r,30)[0] for r in selected]
                paired.append(dict(arm=short,purchases=origin,period=field,population=len(vals),
                    mean_net_r=mean(v["net_r_closed"] for v in vals),mean_pct=mean(v["trading_return_pct"] for v in vals),
                    mean_entries=mean(v["admitted"] for v in vals)))
    table("pre-post-paired.csv",paired)


if __name__=="__main__":
    summary=catalogue()
    routing()
    comparisons()
    frozen_trades()
    atomic_json(EVIDENCE/"register-summary.json",dict(discovery=summary,correlation=correlated_returns()))
    print(summary)

