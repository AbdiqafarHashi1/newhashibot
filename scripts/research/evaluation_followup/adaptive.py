"""Replay online eligibility and priority changes within individual two-phase purchases."""
import argparse
from collections import Counter, defaultdict, deque
from concurrent.futures import ProcessPoolExecutor
import multiprocessing
from pathlib import Path

import numpy as np
import pandas as pd

from paths import OUT
from evaluation_replay import HOUR, Signal, context, curve, digest, identity, market, packed, read_json, simulate, starts
from data import atomic_json, checksum
from evaluation import lineup
from swing import DAY, GENERATOR, PRIMARY, btc_regime, primary_events
from transfer import NAME, shock
from crypto_prop_2step_signals import DONCHIAN, FVG

POLICIES = ("static","rules","recent-rank","context-rank","context-eligible")
LAG = 27*HOUR
MEMORY = 90*DAY
SHARED = None


def market_states(tape):
    close = pd.DataFrame({s:pd.Series({t:b["c"] for t,b in tape.trade[s].items()}) for s in sorted(tape.symbols)})
    log = np.log(close)
    returns = log["BTCUSDT"].diff()
    slow = log.diff(72)
    z = slow["BTCUSDT"]/(returns.rolling(168).std().clip(lower=.0001)*np.sqrt(72))
    breadth = (slow>0).sum(axis=1)/len(close.columns)
    trend = np.select([(z>=1)&(breadth>=.60),(z<=-1)&(breadth<=.40)],[1,-1],default=0)
    expansion = returns.rolling(24).std()>1.35*returns.shift(24).rolling(168).std()
    # Input bars are indexed by opening time. The state is first observable an hour later.
    return {int(t)+HOUR:(int(d),bool(v)) for t,d,v in zip(close.index,trend,expansion,strict=True)}


def shadow_label(tape, at, signal, end):
    start = at+HOUR
    if start+24*HOUR>=end:
        return None
    side,s = signal.side,signal.symbol
    bars = tape.trade[s]
    entry = bars[start]["o"]*(1+side*.001)
    stop = entry-side*signal.stop if signal.fill_relative else signal.stop
    if stop<=0 or side*(entry-stop)<=0:
        return None
    target = entry+1.5*(entry-stop)
    stopped = stop*(1-side*.0015)
    risk = side*(entry-stopped)+.00075*(entry+stopped)
    carry = 0.
    for hour in range(25):
        t = start+hour*HOUR
        b = bars[t]
        if hour and t in tape.funding[s]:
            carry -= side*tape.mark[s][t]["o"]*tape.funding[s][t][1]
        hi,lo = (b["h"],b["l"]) if side>0 else (b["l"],b["h"])
        if side*(b["o"]-stop)<=0:
            raw,is_stop=b["o"],True
        elif side*(b["o"]-target)>=0:
            raw,is_stop=target,False
        elif hour==24:
            raw,is_stop=b["o"],False
        elif side*(lo-stop)<=0:
            raw,is_stop=stop,True
        elif side*(hi-target)>=0:
            raw,is_stop=target,False
        else:
            continue
        price=raw*(1-side*(.0015 if is_stop else .001))
        net=(side*(price-entry)-.00075*(entry+price)+carry)/risk
        return max(-3.,min(3.,net))


def rule_priority(engine, alignment, expansion):
    if alignment:
        if engine==NAME:
            return 1 if expansion else None
        return (1 if engine==FVG else 0) if alignment>0 else None
    if engine==NAME:
        return 0
    return 1 if engine==FVG or (engine==DONCHIAN and expansion) else None


class OnlineHistory:
    def __init__(self):
        self.history=deque()
        self.pending=deque()
        self.sums=Counter()
        self.counts=Counter()

    def advance(self, now):
        while self.pending and self.pending[0][0]+LAG<=now:
            stamp,keys,ret=self.pending.popleft()
            self.history.append((stamp,keys,ret))
            for key in keys:
                self.counts[key]+=1
                self.sums[key]+=ret
        while self.history and self.history[0][0]<now-MEMORY:
            _,keys,ret=self.history.popleft()
            for key in keys:
                self.counts[key]-=1
                self.sums[key]-=ret

    def observe(self, at, engine, alignment, expansion, value):
        if value is not None:
            self.pending.append((at,(engine,(engine,alignment,expansion)),value))

    def score(self, engine, alignment, expansion):
        count=self.counts[engine]
        recent=self.sums[engine]/(12+count)
        key=(engine,alignment,expansion)
        contextual=(8*recent+self.sums[key])/(8+self.counts[key])
        return count,recent,contextual


def select_streams(tape, offered, start, end):
    regimes=market_states(tape)
    book=OnlineHistory()
    selected={p:{} for p in POLICIES}
    records=[]
    count={p:Counter() for p in POLICIES}
    for at,group in sorted(offered.items()):
        if not group:
            continue
        book.advance(at)
        trend, expansion=regimes[at]
        candidates=[]
        for i,s in enumerate(group):
            alignment=trend*s.side
            n,mean,conditional=book.score(s.engine,alignment,expansion)
            priority=rule_priority(s.engine,alignment,expansion)
            label=shadow_label(tape,at,s,end)
            book.observe(at,s.engine,alignment,expansion,label)
            candidates.append(dict(i=i,symbol=s.symbol,engine=s.engine,side=s.side,stop=s.stop,relative=s.fill_relative,
                                   matured=n,recent=mean,context=conditional,rule=priority,label=label,
                                   available_at=at+LAG))
        if at<start:
            continue
        ranks={
            "static":list(range(len(group))),
            "rules":[r["i"] for r in sorted((r for r in candidates if r["rule"] is not None),key=lambda r:r["rule"])],
            "recent-rank":[r["i"] for r in sorted(candidates,key=lambda r:-r["recent"])],
            "context-rank":[r["i"] for r in sorted(candidates,key=lambda r:-r["context"])],
            "context-eligible":[r["i"] for r in sorted((r for r in candidates if r["matured"]<12 or r["context"]>0),
                                                        key=lambda r:-r["context"])],
        }
        for p,indices in ranks.items():
            selected[p][at]=[group[i] for i in indices]
            count[p].update(dict(boundaries=1,offered=len(group),eligible=len(indices),
                                 collisions=int(len(group)>1),reordered=int(indices!=sorted(indices)),
                                 all_deferred=int(not indices)))
        records.append(dict(at=at,trend=trend,expansion=expansion,candidates=candidates,indices=ranks))
    return selected,records,count


def period_curves(cases, calendars):
    by_start={r["start"]:r for r in cases}
    return {period:{name:curve([by_start[t] for t in dates],cutoff) for name,dates in cohorts.items()}
            for period,(cutoff,cohorts) in calendars.items()}


def replay(job):
    policy,cost=job
    window,tape,raw,trail,profile,specs,selected,dates,end,calendars,ident=SHARED
    path=OUT/f"adaptive-{window}-{policy}-{cost}.json.gz"
    key=digest(dict(identity=ident,policy=policy,cost=cost,calendars=calendars))
    if path.exists() and read_json(path)["id"]==key:
        return
    result=simulate(tape,raw,selected[policy],trail,profile,specs,dates,end,cost)
    scores=period_curves(result["cases"],calendars)
    by_start={r["start"]:r for r in result["cases"]}
    regimes={}
    for period,(cutoff,cohorts) in calendars.items():
        regimes[period]={}
        for state in ("up","down","flat"):
            group=[by_start[t] for t in cohorts["rotating"] if btc_regime(tape,t)==state]
            if group:
                regimes[period][state]=curve(group,cutoff)
    packed(path,dict(id=key,identity=ident,policy=policy,stress=result["stress"],calendars=calendars,
                     scores=scores,regimes=regimes,cases=result["cases"]))
    print(window,policy,cost,[(k,v["rotating"]["full"],v["rotating"]["curve"][30]) for k,v in scores.items()],flush=True)


def summarize(window):
    summary={}
    for cost in ("base","combined"):
        control=read_json(OUT/f"adaptive-{window}-static-{cost}.json.gz")
        indexed={r["start"]:r for r in control["cases"]}
        for policy in POLICIES:
            path=OUT/f"adaptive-{window}-{policy}-{cost}.json.gz"
            packet=read_json(path)
            by_start={r["start"]:r for r in packet["cases"]}
            rows={}
            for period,(cutoff,cohorts) in packet["calendars"].items():
                dates=cohorts["rotating"]
                def indicators(cases,t):
                    phases=cases[t]["phases"]
                    finish=phases[1]["passed_at"] if len(phases)==2 else cutoff+1
                    return [int(finish<=cutoff),int(finish<=min(cutoff,t+30*DAY))]
                diff=np.array([indicators(by_start,t) for t in dates])-np.array([indicators(indexed,t) for t in dates])
                rng=np.random.default_rng(288)
                n=len(dates)
                blocks=rng.integers(0,n-5,size=(3000,(n+5)//6))
                idx=(blocks[:,:,None]+np.arange(6)).reshape(3000,-1)[:,:n]
                interval=np.quantile(diff[idx].mean(axis=1),[.025,.975],axis=0)
                score=packet["scores"][period]["rotating"]
                ref=control["scores"][period]["rotating"]
                def breaches(r):
                    return sum(v for k,v in r["failures"].items() if k in ("DAILY_LOSS","STATIC_LOSS"))
                rows[period]=dict(scores=packet["scores"][period],regimes=packet["regimes"][period],
                    pareto_improvement=(score["full"]>=ref["full"] and
                    score["curve"]["30"]>ref["curve"]["30"] and breaches(score)<=breaches(ref)),
                    delta_counts=diff.sum(axis=0).tolist(),paired_95pct=interval.tolist())
            summary[f"{policy}/{cost}"]=dict(periods=rows,sha256=checksum(path))
    atomic_json(OUT/f"adaptive-{window}.json",summary)


def run(window):
    tape,(start,_,end),src=market(window)
    warm=start-30*DAY
    raw,incumbents,trail,profile=context(tape,warm,end)
    specs,streams=shock(tape,warm,end)
    events_path=OUT/f"swing-{window}-events.json.gz"
    events,warm_groups=primary_events(tape,warm,start)
    for r in read_json(events_path)["events"]:
        warm_groups[r["at"]//1000].append(Signal(r["symbol"],PRIMARY,r["side"],r["stop"]))
    specs[PRIMARY]=dict(id=PRIMARY,reward=5.,hours=192*4)
    streams[PRIMARY]=warm_groups
    raw,offered=lineup(raw,incumbents,streams,[NAME,PRIMARY],"add")
    selected,records,counts=select_streams(tape,offered,start,end)
    ident=identity([Path(__file__), Path(__file__).with_name("swing.py"),GENERATOR,OUT/"ADAPTIVE.md",events_path])
    ident.update(archive_inputs=src,decision_sha256=digest(records),warmup=warm)
    packed(OUT/f"adaptive-{window}-decisions.json.gz",dict(identity=ident,counts=counts,records=records))
    monthly=starts(window,start,end)
    rotating=list(range(start,end-90*DAY+1,5*DAY))
    calendars={window:(end,dict(monthly=monthly,rotating=rotating))}
    if window=="benchmark":
        split=1735689600+365*DAY
        calendars["discovery"]=(split,dict(monthly=[t for t in monthly if t<split],
                                          rotating=list(range(start,split-90*DAY+1,5*DAY))))
        calendars["internal"]=(end,dict(monthly=[t for t in monthly if t>=split],
                                        rotating=list(range(split,end-90*DAY+1,5*DAY))))
    dates=sorted({t for _,cs in calendars.values() for ds in cs.values() for t in ds})
    global SHARED
    SHARED=(window,tape,raw,trail,profile,specs,selected,dates,end,calendars,ident)
    with ProcessPoolExecutor(3,mp_context=multiprocessing.get_context("fork")) as pool:
        list(pool.map(replay,[(p,c) for p in POLICIES for c in ("base","combined")]))
    summarize(window)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=("benchmark","prior"),required=True)
    run(parser.parse_args().window)
