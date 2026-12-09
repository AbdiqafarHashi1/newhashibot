"""Complete customer journeys including failed purchases and censored post-pass tails."""
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, replace
import multiprocessing as mp
import numpy as np
import pandas as pd

from reference import CONTROL, CUT, DAY, EVIDENCE, FIRST, GUARDED, archive, context, identity, packed, read_json
from accounts import ARMS
from evaluation import lineup, post
from transfer import NAME, shock
from data import checksum

DATA=None


def run(job):
    label,policy,style=job
    tape,raw,offers,trail,profile,specs,streams,groups,ident=DATA
    raw,offers=lineup(raw,offers,streams,() if style=="incumbent" else (NAME,),style)
    origins=sorted({r["phases"][1]["passed_at"] for cases in groups.values() for r in cases if len(r["phases"])==2})
    paths={t:post(tape,raw,offers,trail,profile,specs,t,CUT,policy) for t in origins}
    independent={t:post(tape,raw,offers,trail,profile,specs,t,CUT,policy,post_pass=False) for t in
                 (archive.epoch(f"{y}-{m:02}-01") for y in (2025,2026) for m in range(1,13)) if t<CUT}
    journeys={}
    for key,cases in groups.items():
        records=[]
        for c in cases:
            row={"purchase":c["start"],"fee":250.,"evaluation_failure":c["failure"],"funded":False,"cash":0.}
            for stage,p in enumerate(c["phases"]):
                row[f"phase{stage+1}_at"]=p["passed_at"]
            if len(c["phases"])==2:
                start=c["phases"][1]["passed_at"]
                r=paths[start]["terminal"]
                row.update(funded=True,target_5_total_at=r["first_5pct_total"],cycle_5_secured_at=r["first_5pct_cycle"],
                           eligible_or_paid_at=r["first_payout"] if policy.mode=="reference" else next(
                               (e["eligible_at"] for e in paths[start]["events"] if "eligible_at" in e),None),
                           first_cash_at=r["first_payout"],cash=r["net_cash"],payouts=r["payouts"],
                           stop=r["reason"],funded_censored_at_cut=r["reason"] is None)
            records.append(row)
        journeys[key]=records
    packed(EVIDENCE/"journey"/(label+".json.gz"),dict(arm=asdict(policy),style=style,identity=ident,
            postpass=paths,independent=independent,journeys=journeys))
    print(label,len(paths),len(independent),flush=True)


def main():
    global DATA
    ctx=context();specs,streams=shock(ctx[0],FIRST,CUT)
    groups={"V1":read_json(EVIDENCE/"evaluation/V1--base.json.gz")["cases"],
            "guarded-V2":read_json(EVIDENCE/"evaluation/guarded-V2--base.json.gz")["cases"],
            "add-shock":read_json(EVIDENCE/("evaluation/"+NAME+"-add--base.json.gz"))["cases"],
            "loss-room":read_json(EVIDENCE/"transfer/benchmark--eval-loss_room--base.json.gz")["cases"]}
    ident=identity()
    ident["mission_code"]={k:v for k,v in ident["mission_code"].items() if k in
        ("reference.py","inputs.py","journey.py","accounts.py","evaluation.py","diagnostic.py",
         "transfer.py","transfer_data.py","signals.py","generations.py","third.py")}
    ident.update(numpy=np.__version__,pandas=pd.__version__,origins={k:[r["phases"] for r in c] for k,c in groups.items()},
                 entry_freeze=checksum(EVIDENCE/"internal-freeze.json"))
    DATA=(*ctx,specs,streams,groups,ident)
    chosen={a.name:a for a in ARMS}
    jobs=[(k,chosen[k],"incumbent") for k in ("F0","F5-monthly5","F1-eval-entries-funded-size","F2-continue-phase2-risk",
                                               "F3-fixed-50","F6-cushion-100")]
    jobs+= [("F7-replace-adaptive",chosen["F6-cushion-100"],"replace-C6"),
            ("F7-replace-principal",replace(chosen["F6-cushion-100"],reserve=.085),"replace-C6")]
    (EVIDENCE/"journey").mkdir(exist_ok=True)
    with ProcessPoolExecutor(3,mp_context=mp.get_context("fork")) as pool:
        list(pool.map(run,jobs))


if __name__=="__main__":
    main()

