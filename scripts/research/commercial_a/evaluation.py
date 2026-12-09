"""Compare frozen sleeves through Cell 47 stage transitions and the same post-pass accounts."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, replace
import multiprocessing as mp
from statistics import median

import numpy as np
import pandas as pd
from reference import (CAPITAL, CONTROL, CUT, DAY, EVIDENCE, FIRST, GUARDED, HOUR, SPLIT,
                       context, digest, identity, packed, read_json, receipt)
from accounts import Account, Arm, MONTHLY
from diagnostic import summarize
from signals import Features
import third
import crypto_prop_2step_campaign as fills
from crypto_prop_2step_signals import Signal
from crypto_prop_ten_coin import PULLBACK
from crypto_prop_v2_refined import stressed_signals

STRESSES = {"base":{}, "fees-spread":{"commission":1.25,"slippage":2.},
    "stop-gap":{"stop_extra":.001}, "delayed":{"delay_entry":1,"delay_target":True},
    "missed":{"missed":.1}, "lot":{"rounding":True},
    "combined":{"commission":1.25,"slippage":2.,"stop_extra":.0005,"delay_entry":1,
                "delay_target":True,"missed":.05,"rounding":True}}
RUNTIME = None


def events():
    third.install()
    frozen=read_json(EVIDENCE/"internal-freeze.json")
    ft=Features(CUT)
    all_events={}
    for c in frozen["candidates"]:
        indices,symbols,sides,stops=ft.events(c,FIRST,CUT)
        rows=defaultdict(list)
        for i,j,side,w in zip(indices,symbols,sides,stops,strict=True):
            rows[int(ft.clock[i])].append(Signal(ft.symbols[j],c["id"],int(side),float(w),True))
        all_events[c["id"]]=rows
    packed(EVIDENCE/"nominee-events.json.gz",dict(unit="UTC seconds; confirmed at actionable opening; distance in quote price",
        frozen_hash=digest(frozen),events={key:[[at,s.symbol,s.side,s.stop] for at,group in rows.items() for s in group]
                                          for key,rows in all_events.items()}))
    return {c["id"]:c for c in frozen["candidates"]},all_events


def lineup(raw,incumbents,streams,names,style):
    def merge(original):
        out={}
        for at in sorted(set(original).union(*(streams[n] for n in names))):
            old=list(original.get(at,())) if style!="standalone" else []
            if style=="replace-C6":
                old=[s for s in old if s.engine!=PULLBACK]
            new=[s for n in names for s in streams[n].get(at,())]
            if old or new:
                out[at]=new+old if style=="priority" else old+new
        return out
    return merge(raw),merge(incumbents)


def post(tape,raw,signals,trail,profile,sleeves,start,end,arm,post_pass=True,trace=False):
    a=Account(tape,signals,trail,start,end,"FUNDED",profile=profile,arm=arm,raw=raw,post_pass=post_pass,sleeves=sleeves)
    snaps={}
    for at in range(start,end,HOUR):
        a.step(at)
        stop=at+HOUR
        if (stop-start) in (30*DAY,60*DAY,90*DAY) or a.failure or stop==end:
            final=summarize(a,start,stop)
            snaps[str((stop-start)//DAY) if (stop-start)%DAY==0 else "terminal"]=final
        if a.failure:
            break
    out=dict(start=start,end=end,snapshots=snaps,terminal=final,payouts=a.payouts,events=a.events)
    if trace:
        out.update(entries=a.entries,trades=a.trades,positions=a.audit["positions"])
    return out


def curve(cases,cutoff=CUT):
    visible=[c for c in cases if c["start"]<cutoff]
    pass1=[];passed=[];p2=[];failures=Counter();censored=0
    for c in visible:
        ph=[p["passed_at"] for p in c["phases"] if p["passed_at"]<=cutoff]
        if ph:
            pass1.append((ph[0]-c["start"])/DAY)
        if len(ph)==2:
            passed.append((ph[1]-c["start"])/DAY)
            p2.append((ph[1]-ph[0])/DAY)
        elif c["failure"] and c["failure_at"]<=cutoff:
            failures[c["failure"]]+=1
        else:
            censored+=1
    n=len(visible)
    return dict(total=n,full=len(passed),phase1=len(pass1),phase2_conditional=len(passed)/len(pass1) if pass1 else None,
                curve={d:sum(t<=d for t in passed) for d in (7,14,21,30,60,90)},eventual_pct=100*len(passed)/n,
                median_days=median(passed) if passed else None,phase1_median_days=median(pass1) if pass1 else None,
                phase2_median_days=median(p2) if p2 else None,failures=dict(failures),unresolved=censored,
                hypothetical_total_fees=250*n,hypothetical_cost_per_pass=250*n/len(passed) if passed else None,
                failed_or_unresolved_fee_cost=250*(n-len(passed)))


def run(job):
    label,names,style,vs,stresskey=job
    tape,base_raw,base_offers,trail,profile,sleeves,streams,starts,reference_phases,input_id=RUNTIME
    raw,signals=lineup(base_raw,base_offers,streams,names,style)
    stress=STRESSES[stresskey]
    ref=label in ("V1","guarded-V2")
    arm=Arm(label,mode="reference",pause_fix=False,guarded=vs,slots=1 if style=="one-slot" else 2)
    policy_id=digest(dict(job=job,inputs=input_id,policy=asdict(arm),stress=stress))
    path=EVIDENCE/"evaluation"/(label+"--"+stresskey+".json.gz")
    if path.exists() and read_json(path).get("id")==policy_id:
        return label,stresskey,"reused"
    previous=fills.TAKER,fills.SLIP
    try:
        fills.TAKER*=stress.get("commission",1)
        fills.SLIP*=stress.get("slippage",1)
        offers=stressed_signals(signals,stress)
        raws=stressed_signals(raw,{"delay_entry":stress.get("delay_entry",0)})
        cases=[]
        for start in starts:
            a=Account(tape,offers,trail,start,CUT,"PHASE_1",profile=profile,arm=arm,raw=raws,stress=stress,sleeves=sleeves)
            for at in range(start,CUT,HOUR):
                a.step(at)
                if a.failure or a.stage=="FUNDED":
                    break
            c=dict(start=start,end=at+HOUR,phases=a.phases,failure=a.failure,failure_at=getattr(a,"failure_at",None),
                   slots=a.audit["slot_events"],peaks=a.audit["stage_peaks"],funnel=dict(a.funnel),reasons=dict(a.blocked),
                   bounds_drawdown_pct=100*a.challenge_drawdown,synchronized_dd_pct=100*a.synced_dd,
                   bound_only_failure=a.bound_failure,counters=dict(a.counters),nominals=dict(a.nominals),
                   min_equity=a.min_equity,fees=-sum(m["fees"] for m in a.months.values()),
                   funding=sum(m["funding"] for m in a.months.values()),utilization=a.util_sum/a.account_hours,
                   occupied_hours=a.hours["occupied"],open_positions=len(a.positions),
                   entries=a.entries,trades=a.trades,positions=a.audit["positions"])
            if ref and stresskey=="base":
                if c["phases"]!=reference_phases[GUARDED if vs else CONTROL][start]:
                    raise ValueError("Evaluation phase timestamps/balances diverged from frozen reference")
            cases.append(c)
        score=curve(cases)
        payload=dict(id=policy_id,inputs=input_id,config=dict(arm=asdict(arm),engines=names,style=style,stress=stress),
                     all_starts=score,discovery_visible_to_2025_end=curve(cases,SPLIT),
                     starts_2026=curve([c for c in cases if c["start"]>=SPLIT]),cases=cases)
        if stresskey=="base" and names:
            post_arms=[replace(MONTHLY,name="protected-monthly5"),
                       replace(MONTHLY,name="fixed-050",sizing="fixed",risk=.005),
                       replace(MONTHLY,name="cushion-100",sizing="cushion",risk=.01)]
            # Distinguish selection on passing from a fixed set of identical original post-pass dates.
            payload["postpass"]={}
            for pa in post_arms:
                times={c["phases"][1]["passed_at"] for c in cases if len(c["phases"])==2}
                matched={ph[1]["passed_at"] for ph in reference_phases[CONTROL].values() if len(ph)==2}
                paths=[post(tape,raw,signals,trail,profile,sleeves,t,min(CUT,t+90*DAY),pa) for t in sorted(times|matched)]
                cont=post(tape,raw,signals,trail,profile,sleeves,FIRST,CUT,pa,post_pass=False,trace=True)
                payload["postpass"][pa.name]=dict(paths=paths,own_pass_times=sorted(times),matched_V1_times=sorted(matched),continuous=cont)
        packed(path,payload)
        return label,stresskey,(score["full"],score["curve"][30],score["failures"])
    finally:
        fills.TAKER,fills.SLIP=previous


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--stress",action="store_true")
    p.add_argument("--workers",type=int,default=3)
    args=p.parse_args()
    global RUNTIME
    tape,raw,offers,trail,profile=context()
    sleeves,streams=events()
    source=receipt()["results"]
    phases={key:{c["start"]:c["phases"] for c in source[key]["evaluation"]} for key in (CONTROL,GUARDED)}
    starts=sorted(phases[CONTROL])
    ident=identity()
    ident["mission_code"]={k:v for k,v in ident["mission_code"].items() if k in (
        "accounts.py","diagnostic.py","evaluation.py","signals.py","generations.py","third.py","reference.py","inputs.py")}
    ident.update(numpy=np.__version__,pandas=pd.__version__,frozen=digest(read_json(EVIDENCE/"internal-freeze.json")),
                 streams=digest({k:[(at,[vars(s) for s in group]) for at,group in v.items()] for k,v in streams.items()}))
    RUNTIME=tape,raw,offers,trail,profile,sleeves,streams,starts,phases,ident
    jobs=[("V1",(),"incumbent",False),("guarded-V2",(),"incumbent",True)]
    confirmation=read_json(EVIDENCE/"frozen-validation.json.gz")["rows"]
    positive=[r["candidate"]["id"] for r in confirmation if min(r["result"]["net_r"],r["result"]["adverse"]["net_r"])>0]
    # Measure standalone transfers for all nominees, including disconfirmed ones.
    for i,n in enumerate(sleeves):
        jobs.append((n+"-standalone",(n,),"standalone",True))
        if n in positive:
            for mode in ["add","priority","replace-C6"]+(["one-slot"] if i==0 else []):
                jobs.append((n+"-"+mode,(n,),mode,True))
    if len(positive)>1:
        jobs.append(("confirmed-joint",tuple(positive),"add",True))
    stresskeys=STRESSES if args.stress else ["base"]
    (EVIDENCE/"evaluation").mkdir(exist_ok=True)
    with ProcessPoolExecutor(args.workers,mp_context=mp.get_context("fork")) as pool:
        for result in pool.map(run,[(*j,s) for j in jobs for s in stresskeys]):
            print(*result,flush=True)


if __name__=="__main__":
    main()

