"""Conditional randomization diagnostic and pooled five-block scorecard for unchanged policies."""
from collections import defaultdict
import json

import numpy as np

from adaptive_study import measure
from portfolio import select_events
from quotes import HERE,OUT,atomic_json,checksum
from session_study import REPORT,SCENARIOS,read_gz


def run():
    scores=json.loads((REPORT/"adaptive-replication-summary.json").read_text())
    policies=read_gz(REPORT/"adaptive-replication-replay.json.gz")["blocks"]
    dates,combined,blocks=[],defaultdict(list),[]
    all_folds=("transfer","june","july","august","review")
    for phase in all_folds:
        extra=phase in ("june","august")
        d=scores["periods"][phase]["dates"]
        dates+=d
        path=REPORT/f"adaptive-{phase}-channel.json.gz" if extra else OUT/f"events-{phase}.json.gz"
        events=read_gz(path)["events"]
        if not extra:
            outcomes=read_gz(OUT/f"ticks-{phase}.json.gz")["outcomes"]
            for e in events:
                e["outcomes"]=outcomes[e["identity"]]
        index={e["identity"]:e for e in events}
        arms=policies[phase]["arms"]
        for name,arm in arms.items():
            combined[name].extend(index[i] for i in arm["selected_ids"])
        if extra:
            collections=defaultdict(list)
            held={r["id"] for r in arms["cautious"]["gated"]}
            f=policies[phase]["features"]
            rank=lambda e: (-(f[e["identity"]]["estimate"]["conditional"] if f[e["identity"]]["estimate"]["support"]>=12 else 0),
                             -e["score"],e["identity"])
            # Sorting priority is only compared within one confirmation time by the original arbiter.
            ordered=sorted(events,key=rank)
            offers=[dict(e,score=-i) for i,e in enumerate(ordered)]
            for i,e in enumerate(offers):
                collections[(d.index(e["day"])//5,e["key"],e["session"])].append(i)
            groups=[(indices,sum(offers[i]["identity"] in held for i in indices)) for indices in collections.values()]
            observed=select_events([e for e in offers if e["identity"] not in held])[0]
            assert [e["identity"] for e in observed]==arms["cautious"]["selected_ids"]
            blocks.append((offers,groups))
    pool={n:measure(rows,dates) for n,rows in combined.items()}
    rng=np.random.default_rng(289)
    draws={"net_r":[],"net_r_5_stress":[],"net_r_15_stress":[],"completed":[],"profit_factor":[]}
    for _ in range(5000):
        kept=[]
        for offers,groups in blocks:
            skipped=set()
            for ix,n in groups:
                if n:
                    skipped.update(rng.choice(ix,n,replace=False))
            kept.extend(select_events([e for i,e in enumerate(offers) if i not in skipped])[0])
        vals=[e["outcomes"]["5"]["net_r"] for e in kept if "net_r" in e["outcomes"]["5"]]
        profit=sum(max(x,0) for x in vals)
        loss=-sum(min(x,0) for x in vals)
        draws["net_r"].append(sum(vals))
        draws["completed"].append(len(vals))
        draws["profit_factor"].append(profit/loss if loss else np.nan)
        for key in ("5_stress","15_stress"):
            draws["net_r_"+key].append(sum(e["outcomes"][key].get("net_r",0) for e in kept))
    measured=scores["ordered_pool"]["cautious"]
    observed={k:measured["5"][k] for k in ("net_r","completed","profit_factor")}
    for k in ("5_stress","15_stress"):
        observed["net_r_"+k]=measured[k]["net_r"]
    diagnostic={}
    for name,values in draws.items():
        a=np.array(values)
        finite=a[np.isfinite(a)]
        assert len(finite)==len(a)
        diagnostic[name]=dict(observed=observed[name],quantiles_025_50_975=np.quantile(a,[.025,.5,.975]).tolist(),
            upper_tail_with_ties=(1+int(np.sum(a>=observed[name]-1e-10)))/(1+len(a)))
    receipt=dict(protocol=checksum(REPORT/"ADAPTIVE-ATTRIBUTION.md"),code=checksum(HERE/"adaptive_attribution.py"),
        source_model=checksum(REPORT/"adaptive-replication-summary.json"),five_ordered_blocks=list(all_folds),
        total_weekdays=len(dates),combined=pool,matched_veto_diagnostic=diagnostic,draws=5000,seed=289,
        permutable_strata=sum(0<n<len(ix) for _,groups in blocks for ix,n in groups),total_strata=sum(len(g) for _,g in blocks))
    atomic_json(REPORT/"adaptive-attribution.json",receipt)
    print("Five ordered blocks")
    for name,rows in pool.items():
        base=rows["5"]
        print(name,base["wins"],base["completed"],base["profit_factor"],base["net_r"],rows["15_stress"]["net_r"])
    print(diagnostic)


if __name__=="__main__":
    run()
