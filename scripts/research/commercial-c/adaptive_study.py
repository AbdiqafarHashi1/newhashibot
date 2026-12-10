"""Chronological eight-policy ablation on identical confirmed prices and ordered transfer paths."""
import argparse
from collections import Counter,defaultdict
from dataclasses import asdict
from itertools import combinations
import json

import numpy as np

from adaptive_inputs import CHRONO, ORDERED, inventories
from position_build import BLOCKS
from adaptive_selector import estimate, observation, regime_series, resolved_label, select
from market import PERIODS, Panel
from paper import stats
from portfolio import select_events
from quotes import HERE,OUT,atomic_json,checksum
from score import freq
from session_study import REPORT,SCENARIOS,read_gz
from study import compressed,fingerprint

POLICIES=("four_frozen","three_gold","fixed_subset","regime_gate","rank_only","eligibility_only","adaptive","sleeve_only")


def measure(rows,dates):
    result={}
    for k,_,_ in SCENARIOS:
        filled=[e for e in rows if "net_r" in e["outcomes"][k]]
        result[k]=dict(**stats([e["outcomes"][k] for e in rows]),frequency=freq(dates,filled))
    return result


def fixed_subset(events,dates):
    matrix=[]
    keys=sorted({e["key"] for e in events})
    for count in range(1,len(keys)+1):
        for subset in combinations(keys,count):
            kept,_=select_events([e for e in events if e["key"] in subset])
            results=measure(kept,dates)
            matrix.append(dict(keys=list(subset),five_fills_per_day=results["5"]["frequency"]["average"],
                five_stress_r=results["5_stress"]["net_r"],fifteen_stress_r=results["15_stress"]["net_r"]))
    eligible=[r for r in matrix if r["five_fills_per_day"]>=4]
    winner=min(eligible or matrix,key=lambda r:((0 if eligible else -r["five_fills_per_day"]),-r["five_stress_r"],-r["fifteen_stress_r"],r["keys"]))
    return winner["keys"],matrix


def groups(rows,field):
    out=defaultdict(list)
    for e in rows:
        out[str(e[field])].append(e["outcomes"]["5"])
    return {k:stats(v) for k,v in sorted(out.items())}


def compare_bootstrap(summaries,policy,control,folds=ORDERED):
    # Paired market weekdays, keeping gaps between the three blocks out of every draw.
    rng=np.random.default_rng(289)
    draws=np.zeros(5000)
    total=0.
    n=0
    for phase in folds:
        arms=summaries[phase]["arms"]
        diffs=np.array([r["net_r"]-arms[control]["daily"][d]["net_r"] for d,r in arms[policy]["daily"].items()])
        starts=rng.integers(0,len(diffs)-4,size=(len(draws),(len(diffs)+4)//5))
        idx=(starts[:,:,None]+np.arange(5)).reshape(len(draws),-1)[:,:len(diffs)]
        draws+=diffs[idx].sum(axis=1)
        total+=diffs.sum()
        n+=len(diffs)
    draws/=n
    return dict(days=n,mean_r_per_day=total/n,paired_95pct=np.quantile(draws,[.025,.975]).tolist(),
                bootstrap_fraction_above_zero=float((draws>0).mean()))


def run(replication=False):
    phases=("discovery","transfer","june","july","august","selection","review") if replication else CHRONO
    folds=("june","august") if replication else ORDERED
    policies=("four_frozen","three_gold","fixed_subset","regime_gate","rank_only","adaptive","cautious_eligibility","cautious","cautious_sleeve") if replication else POLICIES
    primary="cautious" if replication else "adaptive"
    sleeve_control="cautious_sleeve" if replication else "sleeve_only"
    prefix="adaptive-replication" if replication else "adaptive"
    protocol="ADAPTIVE-REPLICATION.md" if replication else "ADAPTIVE-PROTOCOL.md"
    input_path=REPORT/"adaptive-inputs.json"
    inputs=json.loads(input_path.read_text())
    manifest=inventories()
    frozen=json.loads((OUT/"frozen.json").read_text())
    holds={fingerprint(c)[:12]:c["hold"] for c in frozen}
    status=json.loads((OUT/"qualification.json").read_text())["periods"]
    all_events,labels,features,conditions={},[],{},{}
    date_map,static_ids,incomplete,source={},{},{},{}
    for phase in phases:
        new_block=phase in BLOCKS
        if new_block:
            m,start,end=BLOCKS[phase]
            PERIODS[phase]=([m],start,end)
            file=REPORT/f"adaptive-{phase}-channel.json.gz"
            ledger=read_gz(file)
            archive=REPORT/f"adaptive-{phase}-inputs.json"
            assert checksum(archive)==ledger["inputs_sha256"]
            new_inputs=json.loads(archive.read_text())
            manifest.update({(s,m):r for s,r in new_inputs.items()})
            inputs.update({s+"-"+m:r for s,r in new_inputs.items()})
            incomplete[phase]=[d for d in ledger["dates"] if any(day.get(d,0)<120 for day in ledger["coverage"].values())]
            source[phase]=dict(events_sha256=checksum(file),ordered_sha256=checksum(file),inputs_sha256=checksum(archive))
        else:
            file=OUT/f"events-{phase}.json.gz"
            ledger=read_gz(file)
            incomplete[phase]=status[phase]["incomplete_core_days"]
            source[phase]=dict(events_sha256=checksum(file),ordered_sha256=checksum(OUT/f"ticks-{phase}.json.gz") if phase in ORDERED else None)
        events=ledger["events"]
        static_ids[phase]=ledger["selected"]
        symbols=sorted({e["symbol"] for e in events})
        for m in PERIODS[phase][0]:
            for s in symbols:
                original=manifest[s,m]
                r=inputs[s+"-"+m]
                if any(r[k]!=original[k] for k in ("rows_sha256","archive_sha256","url")):
                    raise ValueError("Unpinned adaptive input")
        panel=Panel(phase,symbols=symbols)
        date_map[phase]=panel.daily
        series={s:regime_series(panel.bars(s,15),replication) for s in symbols}
        if phase in ORDERED:
            tick=read_gz(OUT/f"ticks-{phase}.json.gz")["outcomes"]
            assert set(tick)=={e["identity"] for e in events}
        for e in events:
            if phase in ORDERED:
                e["outcomes"]={k:tick[e["identity"]][k] for k,_,_ in SCENARIOS}
            o=observation(e,series[e["symbol"]])
            if o.identity in features:
                raise ValueError("Candidate repeated across folds")
            features[o.identity]=o
            candle=series[e["symbol"]].loc[e["at"]//15*15]
            conditions[o.identity]={name:float(v) if np.isfinite(v) else None for name,v in candle.items()}
            label=resolved_label(o,e,holds[o.sleeve])
            if label:
                labels.append(label)
        all_events[phase]=events
    fixed,matrix=fixed_subset(all_events["discovery"],date_map["discovery"])
    estimates={i:estimate(o,labels,replication) for i,o in features.items()}
    tape,summaries={},{}
    pooled=defaultdict(list)
    pooled_dates=sum((date_map[p] for p in folds),[])
    for phase in phases:
        events=all_events[phase]
        by_id={e["identity"]:e for e in events}
        dates=date_map[phase]
        canonical=static_ids[phase]
        static=[e["identity"] for e in select_events(events)[0]]
        assert canonical==static
        batch_counts=Counter(e["at"] for e in events)
        block=dict(dates=dates,source="ordered_dealer_ticks" if phase in (*ORDERED,*BLOCKS) else "bid_ask_minute_envelopes",
            incomplete_core_days=incomplete[phase],offers=len(events),unique_batches=len(batch_counts),
            simultaneous_batches=sum(n>1 for n in batch_counts.values()),unknown_regimes=sum(
                "unknown" in (features[i].trend,features[i].volatility) for i in by_id),
            supported_offers=sum(estimates[i]["support"]>=12 for i in by_id),arms={})
        tape[phase]=dict(features={i:dict(**asdict(features[i]),condition_values=conditions[i],estimate=estimates[i]) for i in by_id},arms={})
        for policy in policies:
            ids,held,rejected=select(events,features,estimates,policy,set(fixed))
            if policy=="four_frozen":
                assert ids==static
            assert len(ids)+len(held)+len(rejected)==len(events)
            kept=[by_id[i] for i in ids]
            if phase in folds:
                pooled[policy].extend(kept)
            outcomes=measure(kept,dates)
            daily={day:stats([e["outcomes"]["5"] for e in kept if e["day"]==day]) for day in dates}
            admitted=set(ids)
            base=set(static)
            tape[phase]["arms"][policy]=dict(selected_ids=ids,gated=held,arbitration_rejections=rejected,
                added=sorted(admitted-base),displaced=sorted(base-admitted))
            exposures=Counter()
            for e in kept:
                for currency,side in ((e["symbol"][:3],e["side"]),(e["symbol"][3:],-e["side"])):
                    exposures[currency+("+" if side==1 else "-")]+=1
            block["arms"][policy]=dict(selected=len(ids),gated=len(held),arbitration_rejected=len(rejected),
                added=len(admitted-base),displaced=len(base-admitted),scenarios=outcomes,daily=daily,
                by_sleeve=groups(kept,"key"),by_session=groups(kept,"session"),by_symbol=groups(kept,"symbol"),
                by_regime=groups([dict(e,detected=features[e["identity"]].trend+"/"+features[e["identity"]].volatility) for e in kept],"detected"),
                signed_currency_exposure=exposures)
        summaries[phase]=block
    pooled_results={name:measure(rows,pooled_dates) for name,rows in pooled.items()}
    comparisons={p:{c:compare_bootstrap(summaries,p,c,folds) for c in ("four_frozen","fixed_subset","three_gold",sleeve_control)}
                 for p in policies}
    new,base=pooled_results[primary]["5"],pooled_results["four_frozen"]["5"]
    checks=dict(
        higher_net_each_ordered_block=all(summaries[p]["arms"][primary]["scenarios"]["5"]["net_r"]>
            summaries[p]["arms"][c]["scenarios"]["5"]["net_r"] for p in folds for c in ("four_frozen","fixed_subset")),
        minimum_frequency=new["frequency"]["average"]>=4,
        retained_fills=new["completed"]>=.9*base["completed"],
        higher_pooled_pf=(new["profit_factor"] or 0)>(base["profit_factor"] or 0),
        positive_stress_each_block=all(summaries[p]["arms"][primary]["scenarios"][k]["net_r"]>0 for p in folds for k in ("5_stress","15_stress")),
        positive_paired_lower_bound=comparisons[primary]["four_frozen"]["paired_95pct"][0]>0,
        regime_adds_value=new["net_r"]>pooled_results[sleeve_control]["5"]["net_r"])
    target=REPORT/f"{prefix}-replay.json.gz"
    compressed(target,dict(blocks=tape,calibration=matrix,labels=[dict(id=l.observation.identity,available_ms=l.available_ms,net_r=l.net_r) for l in labels]))
    receipt=dict(static_subset=fixed,calibration_subsets=len(matrix),protocol=checksum(REPORT/protocol),source=source,
        inputs=checksum(input_path),code={n:checksum(HERE/n) for n in ("adaptive_study.py","adaptive_selector.py","adaptive_inputs.py","session_study.py","market.py","portfolio.py","score.py","paper.py")},
        tape_sha256=checksum(target),periods=summaries,ordered_pool=pooled_results,paired=comparisons,advance_checks=checks,
        advance=all(checks.values()),connected_deliveries=None)
    atomic_json(REPORT/f"{prefix}-summary.json",receipt)
    for name,scenarios in pooled_results.items():
        v=scenarios["5"]
        print(name,v["completed"],v["wins"],v["profit_factor"],v["net_r"],scenarios["15_stress"]["net_r"])
    print("Fixed",fixed,"checks",checks,"paired",comparisons[primary]["four_frozen"])


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--replication",action="store_true")
    run(parser.parse_args().replication)
