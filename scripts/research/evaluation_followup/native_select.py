"""Prospectively rank candidates with completed, engine-native shadow outcomes."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
import multiprocessing
from pathlib import Path
import numpy as np

import adaptive
from paths import OUT
from evaluation_replay import Arm,HOUR,RoutedAccount,STRESSES,Signal,context,digest,fills,identity,market,packed,read_json
from data import atomic_json,checksum
from evaluation import lineup
from swing import DAY,PRIMARY,primary_events
from transfer import NAME,shock

POLICIES=("friction-rank","native-rank","native-eligible")


def friction(tape,t,s):
    ref=tape.trade[s.symbol][t-HOUR]["c"]
    gap=s.stop if s.fill_relative else s.side*(ref-s.stop)
    return min(3.,.0035*ref/max(gap,ref*.0001))


def label(tape,at,signal,end,trail,profile,specs):
    start=at+HOUR
    detail=dict(created=at,engine=signal.engine,symbol=signal.symbol,side=signal.side,
                friction=friction(tape,at,signal),published=None)
    if start>=end:
        return detail
    pending={start:[signal]}
    a=RoutedAccount(tape,pending,trail,start,end,"PHASE_1",profile=profile,
                    arm=Arm("native-shadow",mode="reference",guarded=True,pause_fix=False),raw=pending,
                    sleeves=specs,stress=STRESSES["combined"],route="")
    for now in range(start,end,HOUR):
        a.step(now)
        if not a.entries:
            return dict(detail,reason="intrinsic-rejection")
        if not a.positions or a.failure:
            break
    if a.positions or not a.trades:
        return dict(detail,reason="unsettled")
    risk=25000*a.entries[0]["risk_pct"]/100
    pnl=sum(t["net"] for t in a.trades)
    closed=max(t["closed"] for t in a.trades)
    return dict(detail,published=closed+HOUR,closed=closed,risk=risk,net=pnl,value=max(-3.,min(3.,pnl/risk)),
                exits=[[t["closed"],t["reason"],t["quantity"],t["net"]] for t in a.trades])


def statistics(history,group,trend,expansion,tape,t):
    counts=Counter()
    returns=Counter()
    costs=Counter()
    for r in history:
        if not r["created"]>=t-90*DAY or r["published"]>t:
            continue
        engine=r["engine"]
        for key in (engine,(engine,r["alignment"],r["expansion"]),(engine,r["symbol"])):
            counts[key]+=1
            returns[key]+=r["value"]
        costs[engine]+=r["friction"]
    rows=[]
    for i,s in enumerate(group):
        e=s.engine
        context_key=(e,trend*s.side,expansion)
        asset_key=(e,s.symbol)
        recent=returns[e]/(12+counts[e])
        context_mean=(8*recent+returns[context_key])/(8+counts[context_key])
        asset_mean=(12*context_mean+returns[asset_key])/(12+counts[asset_key])
        cost=friction(tape,t,s)
        cost_delta=cost-costs[e]/counts[e] if counts[e] else 0.
        rows.append(dict(i=i,engine=e,symbol=s.symbol,side=s.side,n=counts[e],cost=cost,
                         score=asset_mean-cost_delta))
    return rows


def sequence(tape,offers,labels,regimes,start):
    publications=sorted((r for r in labels if r["published"] is not None),key=lambda r:r["published"])
    used=0
    history=[]
    selected={p:{} for p in POLICIES}
    records=[]
    for at,group in sorted(offers.items()):
        if at<start or not group:
            continue
        while used<len(publications) and publications[used]["published"]<=at:
            history.append(publications[used])
            used+=1
        history=[r for r in history if r["created"]>=at-90*DAY]
        trend,expansion=regimes[at]
        rows=statistics(history,group,trend,expansion,tape,at)
        ordered=sorted(rows,key=lambda r:-r["score"])
        eligible=[r for r in ordered if not expansion or r["n"]<24 or r["score"]>=-.15]
        if len(group)>1 and not eligible:
            eligible=ordered[:1]
        ranks={p:[r["i"] for r in candidates] for p,candidates in
               (("friction-rank",sorted(rows,key=lambda r:r["cost"])),("native-rank",ordered),("native-eligible",eligible))}
        for policy,order in ranks.items():
            selected[policy][at]=[group[i] for i in order]
        records.append(dict(at=at,trend=trend,expansion=expansion,rows=rows,ranks=ranks))
    return selected,records


def summarize(window):
    summary={}
    for cost in ("base","combined"):
        control=read_json(OUT/f"adaptive-{window}-static-{cost}.json.gz")
        baseline={c["start"]:c for c in control["cases"]}
        for policy in POLICIES:
            path=OUT/f"adaptive-native-{window}-{policy}-{cost}.json.gz"
            packet=read_json(path)
            cases={c["start"]:c for c in packet["cases"]}
            comparisons={}
            for period,(cutoff,cohorts) in packet["calendars"].items():
                def indicators(case):
                    stages=case["phases"]
                    end=stages[1]["passed_at"] if len(stages)==2 else cutoff+1
                    return [int(end<=cutoff),int(end<=min(cutoff,case["start"]+30*DAY))]
                dates=cohorts["rotating"]
                dif=np.array([indicators(cases[t]) for t in dates])-np.array([indicators(baseline[t]) for t in dates])
                n=len(dates)
                rng=np.random.default_rng(288)
                ix=(rng.integers(0,n-5,size=(3000,(n+5)//6))[:,:,None]+np.arange(6)).reshape(3000,-1)[:,:n]
                delta=dif.sum(axis=0).tolist()
                def flags(score):
                    return sum(v for k,v in score["failures"].items() if k in ("DAILY_LOSS","STATIC_LOSS"))
                term=packet["scores"][period]["rotating"]
                ref=control["scores"][period]["rotating"]
                comparisons[period]=dict(delta_counts=delta,paired_95pct=np.quantile(dif[ix].mean(axis=1),[.025,.975],axis=0).tolist(),
                                         pareto_improvement=(delta[1]>0 and delta[0]>=0 and flags(term)<=flags(ref)),
                                         scores=packet["scores"][period],regimes=packet["regimes"][period])
            summary[f"{policy}/{cost}"]=dict(periods=comparisons,sha256=checksum(path))
    atomic_json(OUT/f"adaptive-native-{window}.json",summary)


def run(window):
    tape,(start,_,end),src=market(window)
    warm=start-30*DAY
    raw,incumbent,trail,profile=context(tape,warm,end)
    specs,streams=shock(tape,warm,end)
    _,personal=primary_events(tape,warm,start)
    swing_path=OUT/f"swing-{window}-events.json.gz"
    for r in read_json(swing_path)["events"]:
        personal[r["at"]//1000].append(Signal(r["symbol"],PRIMARY,r["side"],r["stop"]))
    specs[PRIMARY]=dict(id=PRIMARY,reward=5.,hours=192*4)
    streams[PRIMARY]=personal
    raw,offers=lineup(raw,incumbent,streams,[NAME,PRIMARY],"add")
    controls=OUT/f"adaptive-{window}-static-base.json.gz"
    calendars=read_json(controls)["calendars"]
    dates=sorted({t for _,cs in calendars.values() for ds in cs.values() for t in ds})
    ident=identity([Path(__file__),Path(adaptive.__file__),Path(__file__).with_name("swing.py"),controls,swing_path,
                    OUT/"ADAPTIVE_NATIVE.md",OUT/"ADAPTIVE.md"])
    regimes=adaptive.market_states(tape)
    labels=[]
    old=fills.TAKER,fills.SLIP
    try:
        fills.TAKER*=STRESSES["combined"]["commission"]
        fills.SLIP*=STRESSES["combined"]["slippage"]
        for at,group in sorted(offers.items()):
            trend,expansion=regimes[at]
            for signal in group:
                row=label(tape,at,signal,end,trail,profile,specs)
                labels.append(dict(row,alignment=signal.side*trend,expansion=expansion))
    finally:
        fills.TAKER,fills.SLIP=old
    selected,records=sequence(tape,offers,labels,regimes,start)
    ident.update(archive_inputs=src,label_sha256=digest(labels),decision_sha256=digest(records))
    packed(OUT/f"adaptive-native-{window}-decisions.json.gz",dict(identity=ident,labels=labels,records=records))
    adaptive.SHARED=("native-"+window,tape,raw,trail,profile,specs,selected,dates,end,calendars,ident)
    with ProcessPoolExecutor(3,mp_context=multiprocessing.get_context("fork")) as pool:
        list(pool.map(adaptive.replay,[(p,c) for p in POLICIES for c in ("base","combined")]))
    summarize(window)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=("benchmark","prior"),required=True)
    run(parser.parse_args().window)
