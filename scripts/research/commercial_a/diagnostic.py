"""Paired post-pass, staggered and continuous Funded experiments, with resumable arm receipts."""
import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict
from datetime import datetime, timezone
import multiprocessing as mp
from statistics import mean, median

from accounts import Account, ARMS
from reference import (CAPITAL, CONTROL, CUT, DAY, EVIDENCE, FIRST, GUARDED, HOUR, STORE,
                       archive, context, digest, identity, packed, read_json, receipt)

CTX = None
ORIGINS = None
KEY = None


def summarize(a,start,at):
    entries={(e["at"],e["symbol"]):e for e in a.entries}
    positions=a.audit["positions"]
    risk_r=[p["net"]/entries[p["opened"],p["symbol"]]["liability"] for p in positions]
    gross_r=[p["gross"]/entries[p["opened"],p["symbol"]]["liability"] for p in positions]
    evalues=list(entries.values())
    stopped=a.failure is not None
    total_debit=sum(p["gross"] for p in a.payouts)
    terminal_equity=a.failure_equity if stopped else a.last_equity
    averaging=lambda xs:mean(xs) if xs else None
    return dict(asof=at,followup_days=(at-start)/DAY,stopped=stopped,reason=a.failure,
                firm_flag=a.failure in ("DAILY_LOSS","STATIC_LOSS"),multi_asset_bound_only=a.bound_failure,
                internal_stop=a.failure=="STATIC_GUARD",daily_guard_exits=a.counters["daily_guard"],
                end_equity=terminal_equity,trading_return_pct=100*(terminal_equity+total_debit-CAPITAL)/CAPITAL,
                balance_return_pct=100*(a.balance/CAPITAL-1),net_r_closed=sum(risk_r),gross_r_closed=sum(gross_r),
                closed=len(risk_r),open=len(a.positions),wins=sum(n>0 for n in risk_r),
                profit_factor=sum(max(0,r) for r in risk_r)/-sum(min(0,r) for r in risk_r) if any(r<0 for r in risk_r) else None,
                raw=a.funnel["raw"],confirmed=a.funnel["confirmed"],admitted=len(evalues),
                rejected=a.funnel["confirmed"]-len(evalues),reasons={**dict(a.blocked),
                    "not_dispatched_lock_or_transition":a.funnel["confirmed"]-a.funnel["attempted"]},
                mean_effective_risk_pct=averaging([e["risk_pct"] for e in evalues]),
                mean_nominal_pct=averaging([e["nominal_pct"] for e in evalues]),
                below_nominal=sum(e["nominal_pct"]-e["risk_pct"]>1e-7 for e in evalues),
                mean_stop_dollars=averaging([e["liability"] for e in evalues]),
                nominal_counts=dict(a.nominals),protected_entries=sum(e["protected_state"] for e in evalues),
                protected_hours=a.hours["reduced_state"],completed_recovery_hours=list(a.recoveries),
                pending_recovery_hours=max(0,(at-a.recovery_at)/HOUR) if a.recovery_at is not None else 0,
                locked_hours=a.hours["locked"],paused_hours=a.hours["paused"],review_hours=a.hours["review"],
                awaiting_eligibility_hours=a.hours["awaiting_eligibility"],observed_hours=a.account_hours,
                occupied_hours=a.hours["occupied"],mean_notional_equity=a.util_sum/max(1,a.account_hours),
                mean_margin_fraction_at_10x=a.util_sum/max(1,a.account_hours)/10,
                maximum_notional_equity=a.max_util,mean_open_stop_fraction=a.exposure_sum/max(1,a.account_hours),
                peak_to_trough_bound_pct=100*a.drawdown,synchronized_dd_pct=100*a.synced_dd,
                minimum_floor_cushion=a.min_equity-CAPITAL*.915,synchronized_floor_cushion=a.observed_min-CAPITAL*.915,
                fees=-sum(m["fees"] for m in a.months.values()),funding=sum(m["funding"] for m in a.months.values()),
                closed_slippage=sum(t["slippage"] for t in a.trades),payouts=len(a.payouts),
                gross_debit=total_debit,net_cash=.8*total_debit,
                first_payout=a.payouts[0]["at"] if a.payouts else None,
                first_5pct_total=a.target_5_at,secured_cycles=len(a.events),
                first_5pct_cycle=next((x["secured_at"] for x in a.events if x["net_secured"]>=1250-1e-7),None))


def simulate(arm,start,end,kind,origins,*,trace=False):
    tape,raw,offers,trail,profile=CTX
    a=Account(tape,offers,trail,start,end,"FUNDED",profile=profile,arm=arm,raw=raw,post_pass=kind=="postpass")
    snapshots={}
    for at in range(start,end,HOUR):
        a.step(at)
        when=at+HOUR
        if (when-start) in (30*DAY,60*DAY,90*DAY) or when==end or a.failure:
            summary=summarize(a,start,when)
            snapshots[str((when-start)//DAY) if (when-start)%DAY==0 else "terminal"]=summary
        if a.failure:
            break
    out=dict(start=start,end=end,kind=kind,origins=origins,snapshots=snapshots,terminal=summary,
             payouts=a.payouts,events=a.events,counters=dict(a.counters),
             monthly={m:dict(v) for m,v in a.months.items()})
    if trace:
        out.update(entries=a.entries,trades=a.trades,positions=a.audit["positions"])
    return out


def run_arm(arm):
    sig=digest(dict(inputs=KEY,arm=asdict(arm),origins=ORIGINS,cut=CUT,starts="monthly+postpass"))
    path=EVIDENCE/"funded"/(arm.name+".json.gz")
    if path.exists() and read_json(path).get("id")==sig:
        return arm.name,"reused"
    months=[archive.epoch(f"{y}-{m:02}-01") for y in (2025,2026) for m in range(1,13)
            if archive.epoch(f"{y}-{m:02}-01")<CUT]
    post=[simulate(arm,start,min(CUT,start+90*DAY),"postpass",origins,trace=True) for start,origins in ORIGINS.items()]
    staggered=[simulate(arm,start,min(CUT,start+90*DAY),"staggered",[]) for start in months]
    pre=([simulate(arm,t-30*DAY,t,"prepass",origins) for t,origins in ORIGINS.items()]
         if arm.name in ("F0","F1-eval-entries-funded-size","F2-continue-phase2-risk") else [])
    continuous=simulate(arm,FIRST,CUT,"continuous",[],trace=True)
    payload=dict(id=sig,identity=KEY,policy=asdict(arm),postpass=post,staggered=staggered,prepass=pre,continuous=continuous)
    if arm.name=="F0":
        ref=receipt()["results"][CONTROL]
        # Reproduction checks exact order, entry price, realized legs and debits before the bounded cutoff.
        for field,clock in [("entries","at"),("trades","closed"),("payouts","at")]:
            want=[x for x in ref["continuous"][field] if x[clock]<(CUT if field!="trades" else CUT+1)]
            actual=[{k:x[k] for k in y} for x,y in zip(continuous[field],want,strict=True)]
            if want!=actual:
                raise ValueError("Frozen F0 continuous divergence in "+field)
        for c in ref["evaluation"]:
            if len(c["phases"])!=2:
                continue
            t=c["phases"][1]["passed_at"]
            row=next(p for p in post if p["start"]==t)
            until=row["end"]
            want=[e for e in c["entries"] if e["stage"]=="FUNDED" and t<=e["at"]<until]
            if any(e!={k:a[k] for k in e} for e,a in zip(want,row["entries"],strict=True)):
                raise ValueError("Post-pass timestamp or sizing divergence")
        payload["exact_f0_verified"]=True
    packed(path,payload)
    return arm.name,round(continuous["terminal"]["net_cash"],2)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arms",nargs="*")
    parser.add_argument("--workers",type=int,default=3)
    args=parser.parse_args()
    selected=[a for a in ARMS if not args.arms or a.name in args.arms]
    if args.arms and {a.name for a in selected}!=set(args.arms):
        raise ValueError("Unknown diagnostic arm")
    global CTX,ORIGINS,KEY
    CTX=context()
    source=receipt()["results"]
    ORIGINS={}
    for key in (CONTROL,GUARDED):
        for c in source[key]["evaluation"]:
            if len(c["phases"])==2:
                ORIGINS.setdefault(c["phases"][1]["passed_at"],[]).append(dict(arm=key,purchase=c["start"]))
    relevant=("accounts.py","diagnostic.py","reference.py","inputs.py")
    KEY=identity()
    KEY["mission_code"]={k:v for k,v in KEY["mission_code"].items() if k in relevant}
    (EVIDENCE/"funded").mkdir(exist_ok=True)
    with ProcessPoolExecutor(args.workers,mp_context=mp.get_context("fork")) as pool:
        for key,result in pool.map(run_arm,selected):
            print(key,result,flush=True)


if __name__=="__main__":
    main()

