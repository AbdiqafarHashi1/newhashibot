"""Reconcile portfolio verdicts from individual delayed outcomes and prior saved source studies."""
from collections import defaultdict
import csv
import hashlib
import math

from acquire import HERE, ROOT, checksum, read_json
from profit_first import LATER, book, bootstrap, calendars, locked, offers, prepared, realized_risk
from qualify import lock
from subscriber import result_stats


def reconcile(arm, rows, tape, lag, bps):
    values=[]
    for row in rows:
        attempt=row["arrivals"][str(lag)]
        if "gross_r" in attempt and attempt["until"]<tape["last"]:
            net=attempt["gross_r"]-attempt["funding_r"]-bps/10000*attempt["side_notional_r"]
            values.append((attempt["until"],row["id"],net))
    values.sort()
    expected=result_stats([v for _,_,v in values])
    for k,v in expected.items():
        if v is None:
            if arm[k] is not None:
                raise ValueError(f"Undefined {k} expected")
        elif not math.isclose(v,arm[k],abs_tol=1e-9,rel_tol=1e-9):
            raise ValueError(f"Cash-flow reconciliation differs for {k}")
    if sum(arm["daily_admissions"].values())!=len(rows) or len(rows)!=arm["admissions"]:
        raise ValueError("Daily admissions do not reconcile")
    if not math.isclose(sum(arm["monthly_r"].values()),arm["net_r"],abs_tol=1e-9):
        raise ValueError("Realized months do not reconcile")
    return values


def historic_sources():
    research=ROOT/"docs/research"
    path=research/"daily-specialists/watchlist-trades.csv"
    data=defaultdict(list)
    with path.open() as f:
        for row in csv.DictReader(f):
            if row["symbol"] in ("BTCUSDT","ETHUSDT"):
                data[row["stage"]].append(row)
    spot={}
    for stage,rows in data.items():
        rows.sort(key=lambda r:(r["exitKnownAtUTC"],r["symbol"],r["entryTimeUTC"]))
        risk_r=[float(r["stressReturn"])*float(r["entry"])/(float(r["entry"])-float(r["initialStop"])) for r in rows]
        natural=[v for v,r in zip(risk_r,rows) if r["reason"]!="DECLARED_STAGE_END_LIQUIDATION"]
        spot[stage]=dict(all_equal_notional=result_stats([float(r["stressReturn"]) for r in rows]),
                         all_fixed_risk=result_stats(risk_r),natural_fixed_risk={**result_stats(natural),**realized_risk(natural)},
                         terminal_closes=len(rows)-len(natural))
    alt=read_json(research/"alt-universe/summary.json")
    names=["daily-specialists/watchlist-trades.csv","alt-universe/summary.json","daily-connected/combined-summary.json"]
    return dict(spot=spot,alt_cohorts={r["cohort"]:dict(n=r["stress"]["resolvedCount"],pf=r["stress"]["profitFactor"],
                per_day=r["activity"]["meanPerDay"]) for r in alt["cohorts"]},
                sources={n:checksum(research/n) for n in names})


def summarize(assets, days, closed, daily, months):
    values=[v for _,_,v in sorted(closed)]
    return dict(**result_stats(values),**realized_risk(values),admissions=assets,admissions_per_day=assets/len(days),
                closed_per_day=len(values)/len(days),positive_months=sum(v>0 for v in months.values()),monthly_r=months,
                daily_exit_r=daily)


def main():
    config=locked()
    sources={}
    combined=defaultdict(lambda:dict(closed=[],daily={},months={},admissions=0))
    for fold in ("discovery","december",*LATER):
        tape=offers(fold)
        prepared(tape)
        by_id={r["id"]:r for r in tape["rows"]}
        name=f"profit-{fold}-comparison.json.gz"
        sources[name]=checksum(HERE/name)
        result=book(name)
        for n,digest in result["sources"].items():
            if checksum(HERE/n)!=digest:
                raise ValueError(f"Source changed: {n}")
        for label,portfolio in result["books"].items():
            selected=[by_id[k] for k in portfolio["ids"]]
            if len(set(portfolio["ids"]))!=len(selected):
                raise ValueError("Duplicate admission")
            fingerprint=hashlib.sha256("\n".join(portfolio["ids"]).encode()).hexdigest()
            for key,arm in portfolio["arms"].items():
                lag,fee=key.split("/")
                paths=reconcile(arm,selected,tape,int(lag[:-1]),int(fee[:-3]))
                if arm["ids_sha256"]!=fingerprint:
                    raise ValueError("Changed admission fingerprint")
                if fold in LATER and key=="15m/15bps":
                    c=combined[label]
                    if set(c["daily"]).intersection(arm["daily_exit_r"]):
                        raise ValueError("Repeated calendar dates")
                    c["closed"].extend(paths)
                    c["daily"].update(arm["daily_exit_r"])
                    c["months"].update(arm["monthly_r"])
                    c["admissions"]+=len(selected)
    calendar=calendars("2026-01-01","2026-11-01")
    out={}
    for label,c in combined.items():
        if sorted(c["daily"])!=calendar:
            raise ValueError("Missing date")
        out[label]=summarize(c["admissions"],calendar,c["closed"],c["daily"],c["months"])
    deltas=[out["economic"]["daily_exit_r"][d]-out["static"]["daily_exit_r"][d] for d in calendar]
    for result in out.values():
        del result["daily_exit_r"]
    selected=book("profit-selection.json.gz")
    calibration=dict(all=len(selected),all_joint=config["joint"],
                     in_band_both=sum(all(4<=x[f]["closed_per_day"]<=5 for f in ("discovery","december")) for x in selected))
    eligible=[r for r in book("profit-retrospective.json.gz")["rows"] if (r["profit_factor"] or 0)>=1.5 and r["expectancy_r"]>0]
    decision=dict(sources=sources,selection=calibration,previous_pf_passes=eligible,
                  calendar_days=len(calendar),jan_oct=out,paired_economic_minus_static_r_per_day=sum(deltas)/len(calendar),
                  paired_seven_day_95=bootstrap(deltas),other_instruments=historic_sources(),
                  qualifying_portfolio=None,provider_delivered=None)
    lock(HERE/"profit-decision.json",decision)
    for label in ("economic","cadence","static","alone/basis_shock","alone/swing_continuation"):
        r=out[label]
        print(label,{k:r[k] for k in ("completed","wins","net_r","profit_factor","expectancy_r","closed_per_day","positive_months","longest_loss_streak","closed_drawdown_r")})


if __name__=="__main__":
    main()
