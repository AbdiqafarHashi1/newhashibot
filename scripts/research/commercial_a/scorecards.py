"""Render checkable product scorecards, paired attribution and synchronized-block uncertainty."""
import csv
from collections import Counter, defaultdict
from statistics import mean, median
import numpy as np
from inputs import EVIDENCE, atomic_json
from data import checksum, read_json
from reference import CONTROL, GUARDED, DAY, CAPITAL, CUT, FIRST, SPLIT, receipt
from evaluation import curve
from transfer import NAME

D=EVIDENCE
AVG=lambda xs:mean(xs) if xs else None
MED=lambda xs:median(xs) if xs else None


def table(name,rows):
    keys=list(dict.fromkeys(k for r in rows for k in r))
    with (D/name).open("w",newline="") as f:
        w=csv.DictWriter(f,keys,lineterminator="\n")
        w.writeheader();w.writerows(rows)


def snapshot(row,days):
    r=row["snapshots"].get(str(days))
    if r is not None:return r,True
    last=row["terminal"]
    if last["followup_days"]<days:
        return last,last["stopped"]
    raise ValueError("Missing horizon snapshot")


def horizons():
    score=[];attribution={}
    for path in sorted((D/"funded").glob("*.json.gz")):
        arm=read_json(path)
        groups={k:[p for p in arm["postpass"] if any(o["arm"]==k for o in p["origins"])] for k in (CONTROL,GUARDED)}
        groups["monthly_starts"]=arm["staggered"]
        c=arm["continuous"]["terminal"]
        attribution[path.name.split(".json")[0]]=c
        for key,paths in groups.items():
            for days in (30,60,90):
                seen=[snapshot(p,days) for p in paths]
                complete=[r for r,complete in seen if complete]
                hits=[(r["first_5pct_total"]-p["start"])/DAY for p,(r,_) in zip(paths,seen) if r["first_5pct_total"] is not None]
                cycles=[r for r,_ in seen if r["first_5pct_cycle"] is not None]
                passed=1 if key=="monthly_starts" else len(paths)/20
                admitted=sum(r["admitted"] for r in complete)
                hours=sum(r["observed_hours"] for r in complete)
                score.append(dict(arm=arm["policy"]["name"],origin=key,days=days,starts=len(paths),fully_observed_or_terminal=len(complete),
                    right_censored=len(paths)-len(complete),mean_trading_return_pct=AVG([r["trading_return_pct"] for r in complete]),
                    mean_closed_net_r=AVG([r["net_r_closed"] for r in complete]),mean_gross_r=AVG([r["gross_r_closed"] for r in complete]),
                    mean_effective_risk_pct=sum((r["mean_effective_risk_pct"] or 0)*r["admitted"] for r in complete)/max(1,admitted),
                    cumulative_5_hits=len(hits),cumulative_5_pct=100*len(hits)/len(paths),conditional_days_to_5=MED(hits),
                    secured_calendar_5=len(cycles) if arm["policy"]["mode"]=="monthly" and arm["policy"]["target"]==.05 else None,
                    purchase_to_5_conversion_pct=100*passed*len(hits)/len(paths),
                    raw=sum(r["raw"] for r in complete),confirmed=sum(r["confirmed"] for r in complete),admitted=admitted,
                    rejected=sum(r["rejected"] for r in complete),protected_hours=sum(r["protected_hours"] for r in complete),
                    locked_hours=sum(r["locked_hours"] for r in complete),observed_hours=hours,
                    max_synchronized_dd_pct=max(r["synchronized_dd_pct"] for r in complete),
                    max_adverse_bound_dd_pct=max(r["peak_to_trough_bound_pct"] for r in complete),
                    internal_stops=sum(r["internal_stop"] for r in complete),firm_flags=sum(r["firm_flag"] for r in complete),
                    asynchronous_only=sum(r["bound_only_failure"] if "bound_only_failure" in r else r["multi_asset_bound_only"] for r in complete),
                    alive_at_horizon=sum(not r["stopped"] for r in complete),
                    paid=sum(r["payouts"]>0 for r in complete),repeat_paid=sum(r["payouts"]>1 for r in complete),
                    gross_debit=sum(r["gross_debit"] for r in complete),trader_cash=sum(r["net_cash"] for r in complete),
                    min_internal_cushion=min(r["minimum_floor_cushion"] for r in complete),
                    mean_margin_fraction_at_10x=AVG([r["mean_margin_fraction_at_10x"] for r in complete])))
    table("funded-horizons.csv",score)
    atomic_json(D/"continuous-attribution.json",attribution)


def product():
    rows=[];engines=[];ceiling={}
    for path in sorted((D/"evaluation").glob("*.json.gz")):
        study=read_json(path)
        for block,k in [("all","all_starts"),("2025_censored","discovery_visible_to_2025_end"),("2026","starts_2026")]:
            s=study[k]
            row=dict(portfolio=path.name.split("--")[0],stress=path.name.split("--")[1].split(".json")[0],block=block)
            row.update({k:v for k,v in s.items() if k not in ("curve","failures")})
            row.update({f"by_{d}":v for d,v in s["curve"].items()})
            row.update({f"by_{d}_pct":100*v/s["total"] for d,v in s["curve"].items()})
            row.update(internal_stops=s["failures"].get("STATIC_GUARD",0),
                       firm_flags=sum(v for k,v in s["failures"].items() if k in ("STATIC_LOSS","DAILY_LOSS")))
            rows.append(row)
        if not path.name.endswith("--base.json.gz"):continue
        name=path.name.split("--")[0]
        p1=sum(bool(c["phases"]) for c in study["cases"]);reasons=Counter();fr=Counter();gap=[]
        by=defaultdict(list);entries=0;collisions=0;occupied=hours=0;fees=funding=0.;pair_dates=set()
        for c in study["cases"]:
            fr.update(c["funnel"]);reasons.update(c["reasons"]);entries+=len(c["entries"])
            hours+=(c["end"]-c["start"])/3600;occupied+=c["occupied_hours"]
            collisions+=sum(s["competing"] for s in c["slots"])
            pair_dates.update(s["at"] for s in c["slots"] if s["competing"])
            fees+=c["fees"];funding+=c["funding"]
            if len(c["phases"])<2:
                stage="PHASE_2" if c["phases"] else "PHASE_1"
                gap.append(100*((1.05 if c["phases"] else 1.08)-c["peaks"].get(stage,CAPITAL)/CAPITAL))
            idx={(e["at"],e["symbol"]):e for e in c["entries"]}
            legs=defaultdict(list)
            for t in c["trades"]:legs[t["opened"],t["symbol"]].append(t)
            for p in c["positions"]:
                e=idx[p["opened"],p["symbol"]]
                trs=legs[p["opened"],p["symbol"]]
                by[p["stage"],p["engine"]].append((p,e,trs))
        for (stage,engine),group in by.items():
            nr=[p["net"]/e["liability"] for p,e,_ in group]
            neg=sum(-min(0,v) for v in nr)
            engines.append(dict(portfolio=name,stage=stage,engine=engine,closed=len(nr),net_r=sum(nr),expectancy_r=mean(nr),
                profit_factor=sum(max(0,v) for v in nr)/neg if neg else None,win_rate=mean(v>0 for v in nr),
                hours=mean((p["closed"]-p["opened"])/3600 for p,e,t in group),mean_mfe_geometry_r=mean(p["mfe"] for p,e,t in group),
                mean_mae_geometry_r=mean(p["mae"] for p,e,t in group),risk_pct=mean(e["risk_pct"] for p,e,t in group),
                giveback_net_r=mean((p["mfe"]*p["quantity"]*p["distance"]-p["net"])/e["liability"] for p,e,t in group),
                fees=sum(t["fees"] for p,e,l in group for t in l),slippage=sum(t["slippage"] for p,e,l in group for t in l),
                funding=sum(t["funding"] for p,e,l in group for t in l),distinct_events=len({(p["symbol"],p["opened"],p["side"]) for p,e,t in group}),
                exits=dict(Counter(p["reason"] for p,e,t in group))))
        ceiling[name]=dict(phase1=p1,full=study["all_starts"]["full"],signals=dict(fr),rejections=dict(reasons),
            near_miss_gap_pct=gap,within_one_point=sum(v<=1 for v in gap),occupied_fraction=occupied/hours,fees=fees,funding=funding,
            competing_events=collisions,unique_competing_hours=len(pair_dates),max_sync_dd=max(c["synchronized_dd_pct"] for c in study["cases"]),
            max_bound_dd=max(c["bounds_drawdown_pct"] for c in study["cases"]),max_aggregate_cost=250*20)
    table("evaluation-scorecards.csv",rows);table("trading-scorecards.csv",engines);atomic_json(D/"ceiling-attribution.json",ceiling)


def bootstrap():
    trials=[r for i in (1,2,3) for r in read_json(D/f"g{i}-train.json.gz")["rows"]]
    matrix=np.asarray([r["result"]["weeks"] for r in trials])
    frozen=read_json(D/"internal-freeze.json")
    ids=[c["id"] for c in frozen["candidates"]]
    rng=np.random.default_rng(4762);stats={}
    for length in (1,2,4):
        n=matrix.shape[1]
        a=np.stack([matrix[:,i:i+length].sum(axis=1) for i in range(0,n,length)],axis=1)
        normal=np.sqrt((a*a).sum(axis=1));safe=np.where(normal>0,normal,1)
        signs=rng.choice((-1,1),(6000,a.shape[1]))
        maximum=(signs@a.T/safe).max(axis=1)
        score=matrix.sum(axis=1)/safe
        stats[length]={r["candidate"]["id"]:(1+int(np.sum(maximum>=score[i])))/(1+len(maximum))
                       for i,r in enumerate(trials) if r["candidate"]["id"] in ids}
    validation=read_json(D/"frozen-validation.json.gz")["rows"]
    robustness={}
    for r in validation:
        b=np.array(r["result"]["weeks"]);n=len(b)
        c={}
        for length in (2,4):
            offset=rng.integers(0,n,(6000,int(np.ceil(n/length))))
            index=(offset[:,:,None]+np.arange(length))%n
            values=b[index.reshape(len(offset),-1)[:,:n]].sum(axis=1)
            c[length]=np.quantile(values,[.025,.5,.975]).tolist()
        robustness[r["candidate"]["id"]]=dict(weekly_block_ci_net_r=c,
            minus_best_30day_block=r["result"]["net_r"]-max(r["result"]["blocks"]),
            minus_best_asset=r["result"]["net_r"]-max(r["result"]["by_symbol"].values()),
            halves=r["result"]["halves"],by_side=r["result"]["by_side"])
    # Paired start blocks retain neighbouring, overlapping cohorts; intervals remain descriptive.
    def early(file):
        rows=read_json(file)["cases"]
        return np.array([len(c["phases"])==2 and c["phases"][-1]["passed_at"]-c["start"]<=30*DAY for c in rows],int)
    v2=early(D/"evaluation/guarded-V2--base.json.gz")
    z=early(D/"transfer/benchmark--eval-loss_room--base.json.gz")-v2
    ci={}
    for length in (3,6):
        offset=rng.integers(0,len(z),(6000,int(np.ceil(len(z)/length))))
        index=(offset[:,:,None]+np.arange(length))%len(z)
        ci[length]=np.quantile(z[index.reshape(len(offset),-1)[:,:len(z)]].mean(axis=1)*100,[.025,.5,.975]).tolist()
    atomic_json(D/"uncertainty.json",dict(seed=4762,development_trials=len(trials),null="shared calendar-block sign flips; max standardized sum over all 216 rules",
        fwer_one_sided=stats,validation=robustness,loss_room_minus_guarded_v2_day30_paired_pp=ci,
        dependent_cohorts=True,independent_candidates=0))


def journeys():
    records=[];matched=[]
    for path in sorted((D/"journey").glob("*.json.gz")):
        q=read_json(path)
        for name,rows in q["journeys"].items():
            yes=[r for r in rows if r["funded"]];paid=[r for r in yes if r["cash"]>0]
            records.append(dict(eval=name,funded=path.name.split(".json")[0],purchases=len(rows),passes=len(yes),
                first_5_since_funding=sum(bool(r["target_5_total_at"]) for r in yes),first_paid=len(paid),
                repeat_paid=sum(r.get("payouts",0)>=2 for r in rows),full_conversion_pct=100*len(paid)/len(rows),
                median_purchase_to_cash_days=MED([(r["first_cash_at"]-r["purchase"])/DAY for r in paid]),
                median_funding_to_cash_days=MED([(r["first_cash_at"]-r["phase2_at"])/DAY for r in paid]),
                calendar_5_targets=sum(r["cycle_5_secured_at"] is not None for r in yes) if q["arm"]["mode"]=="monthly" else None,
                modeled_cash=sum(r["cash"] for r in rows),total_assumed_challenge_spend=sum(r["fee"] for r in rows),
                modeled_cash_less_purchase_cost=sum(r["cash"]-r["fee"] for r in rows)))
        for label,times in [("independent",list(q["independent"])),("V1",[str(r["phase2_at"]) for r in q["journeys"]["V1"] if r["funded"]])]:
            for days in (30,60,90):
                source=q["independent"] if label=="independent" else q["postpass"]
                sr=[snapshot(source[t],days) for t in times]
                exact=[r for r,e in sr if e]
                matched.append(dict(arm=path.name.split(".json")[0],origins=label,days=days,starts=len(times),censored=len(times)-len(exact),
                    hits5=sum(bool(r["first_5pct_total"]) for r,_ in sr),mean_pct=AVG([r["trading_return_pct"] for r in exact]),
                    mean_closed_r=AVG([r["net_r_closed"] for r in exact]),payers=sum(r["payouts"]>0 for r,_ in sr),
                    cash=sum(r["net_cash"] for r,_ in sr),stops=sum(r["internal_stop"] for r,_ in sr),firm_flags=sum(r["firm_flag"] for r,_ in sr)))
    table("customer-journey.csv",records);table("long-path-horizons.csv",matched)


def main():
    horizons();product();bootstrap();journeys()
    allrows=[]
    for p in sorted((D/"transfer").glob("*.json.gz")):
        r=read_json(p)
        if "continuous" not in r:continue
        m=r["continuous"]["terminal"]
        window,arm,scenario=p.name.removesuffix(".json.gz").split("--")
        allrows.append(dict(window=window,arm=arm,scenario=scenario,eligible_calendar_months=22 if window=="benchmark" else 9,
              secured_5_cycles=sum(e["net_secured"]>=1250-1e-7 for e in r["continuous"]["events"]),
              payouts=m["payouts"],gross_debit=m["gross_debit"],net_cash=m["net_cash"],internal_cushion=m["minimum_floor_cushion"],
              synced_dd_pct=m["synchronized_dd_pct"],bound_dd_pct=m["peak_to_trough_bound_pct"],reason=m["reason"],
              observed_days=m["followup_days"],mean_risk_pct=m["mean_effective_risk_pct"],net_r=m["net_r_closed"],
              no_new_risk_hours=m["locked_hours"],review_hours=m["review_hours"]))
    table("funded-stress-and-transfer.csv",allrows)


if __name__=="__main__":
    main()

