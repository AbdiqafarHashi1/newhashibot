"""Follow the matched factorial with full C1+C2 risk, stress and customer journeys."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
import multiprocessing as mp
from pathlib import Path
import numpy as np
import pandas as pd

from accounts import ARMS, Arm
from data import checksum
from reference import FIRST, CUT, EVIDENCE, REFERENCE, CONTROL, context, identity, receipt, read_json
from evaluation import STRESSES, lineup
from transfer import NAME, load_prior, shock, archive
import journey
import transfer


def main(mode):
    if mode=="prior-2024":
        ctx,start,end=load_prior()
        cohort=read_json(REFERENCE/"docs/research/crypto-prop-v2-final-20261209/prior-2024.json.gz")["results"][CONTROL]["evaluation"]
        purchases=[archive.epoch(f"2024-{m:02}-01") for m in range(1,10)]
    else:
        ctx,start,end=context(),FIRST,CUT
        cohort=receipt()["results"][CONTROL]["evaluation"]
        purchases=[c["start"] for c in cohort]
    tape,raw,inc,trail,profile=ctx
    specs,streams=shock(tape,start,end)
    raw,inc=lineup(raw,inc,streams,(),"replace-C6")
    ident=identity()
    relevant={"core_transfer.py","reference.py","inputs.py","transfer.py","transfer_data.py","accounts.py",
              "evaluation.py","diagnostic.py","third.py","signals.py","generations.py","journey.py"}
    ident["mission_code"]={k:v for k,v in ident["mission_code"].items() if k in relevant}
    ident.update(portfolio="C1+C2; C6 removed before dispatch",numpy=np.__version__,pandas=pd.__version__,
                 frozen=checksum(EVIDENCE/"internal-freeze.json"),
                 data=checksum(EVIDENCE/("prior-2024-manifest.json" if mode=="prior-2024" else "inputs.json")))
    base=next(a for a in ARMS if a.name=="F6-cushion-100")
    core=[("F6-core-adaptive",base,"incumbent"),("F6-core-principal",replace(base,reserve=.085),"incumbent")]
    if mode=="journey":
        paths={"V1":"evaluation/V1--base.json.gz","guarded-V2":"evaluation/guarded-V2--base.json.gz",
               "add-shock":"evaluation/"+NAME+"-add--base.json.gz","loss-room":"transfer/benchmark--eval-loss_room--base.json.gz",
               "core":"transfer/benchmark--eval-core--base.json.gz",
               "core-loss-room":"transfer/benchmark--eval-core-loss-room--base.json.gz"}
        groups={k:read_json(EVIDENCE/v)["cases"] for k,v in paths.items()}
        ident["origins"]={k:[r["phases"] for r in c] for k,c in groups.items()}
        journey.DATA=(tape,raw,inc,trail,profile,specs,streams,groups,ident)
        with ProcessPoolExecutor(2,mp_context=mp.get_context("fork")) as pool:
            list(pool.map(journey.run,core))
    else:
        origins=sorted({c["phases"][1]["passed_at"] for c in cohort if len(c["phases"])==2})
        transfer.SHARED=(tape,raw,inc,trail,profile,specs,streams,start,end,purchases,origins,ident)
        jobs=[(mode,l,"funded",style,"",a,s) for l,a,style in core for s in STRESSES]
        for name,style,route in (("eval-core","incumbent",""),("eval-core-loss-room","add","loss_room")):
            arm=Arm(name,mode="reference",guarded=True,pause_fix=False)
            jobs.extend((mode,name,"evaluation",style,route,arm,s) for s in ("base","combined"))
        with ProcessPoolExecutor(3,mp_context=mp.get_context("fork")) as pool:
            for result in pool.map(transfer.replay,jobs):
                print(mode,*result,flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode",required=True,choices=("benchmark","prior-2024","journey"))
    main(parser.parse_args().mode)

