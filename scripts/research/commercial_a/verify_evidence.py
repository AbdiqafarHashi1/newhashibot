"""Read-only cross-check of submitted artifacts, trial identities, decisions and scoped code."""
import csv
from pathlib import Path
from collections import Counter
import hashlib
import math
import subprocess

from inputs import EVIDENCE, ROOT
from data import read_json, checksum

NAME="idiosyncratic_exhaustion.0.runner"


def verify():
    checks=0
    def require(value,label):
        nonlocal checks
        if not value:raise ValueError(label)
        checks+=1
    manifest=read_json(EVIDENCE/"package-identity.json")
    for path,sha in manifest["execution_inputs"].items():
        require(checksum(ROOT/path)==sha,path)
        if path.startswith("scripts/") and not path.endswith(("verify_evidence.py","package_evidence.py")):
            old=subprocess.check_output(["git","show",manifest["numerical_results_commit"]+":"+path],cwd=ROOT)
            require((ROOT/path).read_bytes().rstrip(b"\r\n")==old.rstrip(b"\r\n"),"Numerical runner "+path)
    for d in manifest["datasets"]:
        require(checksum(EVIDENCE/d["manifest"])==d["sha256"],d["purpose"])
    listed={}
    for l in (EVIDENCE/"SHA256SUMS").read_text().splitlines():
        sha,path=l.split("  ",1)
        listed[path]=sha
        require(checksum(EVIDENCE/path)==sha,path)
    require(set(listed)=={str(p.relative_to(EVIDENCE)) for p in EVIDENCE.rglob("*") if p.is_file() and p.name!="SHA256SUMS"},
            "Incomplete artifact inventory")
    freeze=read_json(EVIDENCE/"internal-freeze.json")
    for p,sha in freeze["receipts"].items():require(checksum(EVIDENCE/p)==sha,p)
    for name,sha in freeze["implementation"].items():
        blob=subprocess.check_output(["git","show",f'{manifest["candidate_freeze"]}:scripts/research/commercial_a/{name}'],cwd=ROOT)
        require(hashlib.sha256(blob).hexdigest()==sha,name)
    regs=list(csv.DictReader((EVIDENCE/"trial-register.csv").open()))
    require(len({r["trial_sha256"] for r in regs})==len(regs)==216,"Trial register")
    require(Counter(r["development_gate"] for r in regs)=={"True":10,"False":206},"Development survivor count")
    valid=read_json(EVIDENCE/"frozen-validation.json.gz")["rows"]
    require([r["candidate"]["id"] for r in valid if min(r["result"]["net_r"],r["result"]["adverse"]["net_r"])>0]==[NAME],
            "Frozen transfer")
    for file,full,early in [("evaluation/V1--base",10,4),("evaluation/guarded-V2--base",11,6),
                    ("transfer/benchmark--eval-loss_room--base",13,8),("transfer/prior-2024--eval-loss_room--base",1,0)]:
        r=read_json(EVIDENCE/(file+".json.gz"))
        require((r["all_starts"]["full"],r["all_starts"]["curve"]["30"])==(full,early),file)
        require(all(c["start"]<=c["end"] for c in r["cases"]),file+" clocks")
    f0=read_json(EVIDENCE/"funded/F0.json.gz")
    require(f0["exact_f0_verified"] and f0["continuous"]["terminal"]["payouts"]==6,"F0 reproduction")
    f2=read_json(EVIDENCE/"funded/F2-continue-phase2-risk.json.gz")["continuous"]["terminal"]
    require(set(f2["nominal_counts"])=={"1.45","1.95"} and f2["reason"]=="STATIC_GUARD","F2 continuation")
    for window,n in [("benchmark",6),("prior-2024",2)]:
        core=read_json(EVIDENCE/"transfer"/f"{window}--F6-core-adaptive--base.json.gz")["continuous"]
        require(len(core["events"])==len(core["payouts"])==n and all(e["net_secured"]>=1250-1e-7 for e in core["events"]),
                "Core matched target "+window)
        require(math.isclose(.8*sum(x["gross"] for x in core["payouts"]),core["terminal"]["net_cash"]),"Debit reconciliation")
    for p in (EVIDENCE/"journey").glob("*.json.gz"):
        r=read_json(p)
        for group,purchases in r["journeys"].items():
            require(len(purchases)==20 and all(x["fee"]==250 for x in purchases),p.name+"/"+group)
            require(all(x["funded"] or x["cash"]==0 for x in purchases),"Failed purchase paid")
    require(not read_json(EVIDENCE/"positioning-transfer.json")["both_windows_clear_gate"],"Positioning gate")
    print(f"Verified {checks} checks across {len(listed)} evidence objects, {len(regs)} discovery trials and "
          f'{len(list((EVIDENCE/"journey").glob("*.json.gz")))} full-lifecycle Funded arms.')


if __name__=="__main__":
    verify()
