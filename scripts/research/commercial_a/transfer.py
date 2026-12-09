"""Frozen-sleeve transfer, Funded stress and phase-routing follow-ups."""
import argparse
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, replace
import multiprocessing as mp
import numpy as np
import pandas as pd

from reference import (CAPITAL, CONTROL, CUT, DAY, EVIDENCE, FIRST, GUARDED, HOUR, SPLIT, archive,
                       Tape, SYMBOL_UNIVERSE, context, digest, identity, macro_filter, packed,
                       pinned_inputs, raw_lineup, read_json, receipt)
from accounts import Account, Arm, ARMS, MONTHLY
from evaluation import STRESSES, curve, lineup
from diagnostic import summarize
from transfer_data import PAST
from signals import Features
from third import directions
from crypto_prop_2step_signals import Signal
from crypto_prop_ten_coin import PULLBACK, DONCHIAN
from crypto_prop_v2_refined import stressed_signals
import crypto_prop_2step_campaign as fills

NAME="idiosyncratic_exhaustion.0.runner"
SHARED=None


class ShockPanel(Features):
    """The frozen shock rule requires trade OHLC only. Exact parity is checked on the development stream."""
    directions=directions

    def __init__(self,clock,symbols,prices):
        self.clock,self.symbols,self.p=clock,symbols,prices
        close,high,low=prices["close"],prices["high"],prices["low"]
        ret=np.log(close).diff()
        self.vol=ret.rolling(48).std().shift().clip(lower=.0001)
        self.z=ret/self.vol
        btc=ret["BTCUSDT"]
        beta=ret.rolling(168).cov(btc).div(btc.rolling(168).var(),axis=0).shift().clip(-3,3)
        residual=ret-beta.mul(btc,axis=0)
        self.rz=residual/residual.rolling(72).std().shift().clip(lower=.0002)
        self.res24=residual.rolling(24).sum()
        self.atr=np.maximum(high-low,np.maximum((high-close.shift()).abs(),(low-close.shift()).abs())).rolling(24).mean()


def shock(tape,start,end):
    syms=sorted(tape.symbols)
    clock=np.array(sorted(tape.trade[syms[0]]))
    frames={k:pd.DataFrame({s:[tape.trade[s][t][field] for t in clock] for s in syms},index=clock)
            for k,field in [("close","c"),("high","h"),("low","l")]}
    ft=ShockPanel(clock,syms,frames)
    spec=next(c for c in read_json(EVIDENCE/"internal-freeze.json")["candidates"] if c["id"]==NAME)
    idx,js,sides,widths=ft.events(spec,start,end)
    events=defaultdict(list)
    for i,j,s,w in zip(idx,js,sides,widths,strict=True):
        events[int(clock[i])].append(Signal(syms[j],NAME,int(s),float(w),True))
    if start==FIRST:
        old=read_json(EVIDENCE/"nominee-events.json.gz")["events"][NAME]
        actual=[[at,s.symbol,s.side,s.stop] for at,signals in events.items() for s in signals]
        if len(old)!=len(actual) or any(a[:3]!=b[:3] or abs(a[-1]-b[-1])>1e-8*max(1,abs(a[-1])) for a,b in zip(old,actual)):
            raise ValueError("Frozen signal diverged on the complete benchmark")
    return {NAME:spec},{NAME:events}


def load_prior():
    start,end=archive.epoch("2024-01-01"),archive.epoch("2024-10-01")
    archive.MONTHS=tuple(f"2023-{m:02d}" for m in (10,11,12))+tuple(f"2024-{m:02d}" for m in range(1,10))
    archive.OUT=PAST
    def only_verified(path,url):
        if not path.exists():
            raise FileNotFoundError(url)
        return path
    archive.retrieve_path=only_verified
    markets,rows=archive.load_campaign(SYMBOL_UNIVERSE,variable_funding=True)
    expected=read_json(EVIDENCE/"prior-2024-manifest.json")["objects"]
    if sorted((r["source"],r["sha256"]) for r in rows)!=sorted((r["url"],r["sha256"]) for r in expected):
        raise ValueError("Prior tape mismatch")
    tape=Tape(markets,SYMBOL_UNIVERSE)
    raw,trail=raw_lineup(tape.trade,start,end)
    return (tape,raw,macro_filter(tape.trade,raw,SYMBOL_UNIVERSE),trail,pinned_inputs()[-1]),start,end


class RoutedAccount(Account):
    def __init__(self,*args,route,**kwargs):
        super().__init__(*args,**kwargs)
        self.route=route
        self.phase_start=self.start
        self.phase_peak=CAPITAL

    def advance(self,quotes,when):
        prior=self.stage
        super().advance(quotes,when)
        if prior!=self.stage:
            self.phase_start=when
            self.phase_peak=CAPITAL

    def enter(self,signal,quotes,marks):
        if self.stage!="FUNDED" and self.route:
            new=signal.engine==NAME
            equity=self.equity(marks,"o")
            self.phase_peak=max(self.phase_peak,equity)
            time_in_phase=self.at-self.phase_start
            phase_only=(self.route=="phase2" and self.stage=="PHASE_2" or self.route=="phase1" and self.stage=="PHASE_1")
            conserve=(self.route=="late" and time_in_phase>=21*DAY or self.route=="loss_room" and equity<CAPITAL*.975 or
                      self.route=="giveback" and self.phase_peak>=CAPITAL*1.035 and equity<self.phase_peak-.02*CAPITAL)
            if (phase_only or conserve) and not new and (conserve or signal.engine==PULLBACK):
                self.funnel["attempted"]+=1
                self.blocked["phase_route"]+=1
                return
            if self.route in ("phase1","phase2") and new and not phase_only:
                self.funnel["attempted"]+=1
                self.blocked["phase_route"]+=1
                return
        super().enter(signal,quotes,marks)


def replay(job):
    window,label,kind,style,route,arm,stresskey=job
    tape,raw0,offer0,trail,profile,specs,streams,start,end,eval_starts,origins,ident=SHARED
    names=() if style=="incumbent" else (NAME,)
    raw,offers=lineup(raw0,offer0,streams,names,style)
    s=STRESSES[stresskey]
    trial=digest(dict(ident=ident,window=window,label=label,style=style,route=route,policy=asdict(arm),stress=s))
    outfile=EVIDENCE/"transfer"/f"{window}--{label}--{stresskey}.json.gz"
    if outfile.exists() and read_json(outfile)["id"]==trial:
        return label,stresskey,"reused"
    offered=stressed_signals(offers,s)
    raws=stressed_signals(raw,{"delay_entry":s.get("delay_entry",0)})
    old=fills.TAKER,fills.SLIP
    fills.TAKER*=s.get("commission",1);fills.SLIP*=s.get("slippage",1)
    def account(t,last,stage,postpass):
        return RoutedAccount(tape,offered,trail,t,last,stage,profile=profile,arm=arm,raw=raws,sleeves=specs,
                             stress=s,post_pass=postpass,route=route)
    def funded(t,last,match):
        a=account(t,last,"FUNDED",match)
        snaps={}
        for at in range(t,last,HOUR):
            a.step(at)
            now=at+HOUR
            if now-t in (30*DAY,60*DAY,90*DAY) or now==last or a.failure:
                terminal=summarize(a,t,now)
                snaps[str((now-t)//DAY) if (now-t)%DAY==0 else "terminal"]=terminal
            if a.failure:break
        return dict(start=t,end=last,snapshots=snaps,terminal=terminal,events=a.events,payouts=a.payouts)
    try:
        out=dict(id=trial,context=ident,policy=asdict(arm),style=style,route=route,stress=s)
        if kind=="funded":
            out["continuous"]=funded(start,end,False)
            out["postpass"]=[funded(t,min(t+90*DAY,end),True) for t in origins if t<end]
            result=round(out["continuous"]["terminal"]["net_cash"],2)
        else:
            cases=[]
            for t in eval_starts:
                a=account(t,end,"PHASE_1",False)
                for at in range(t,end,HOUR):
                    a.step(at)
                    if a.failure or a.stage=="FUNDED":break
                cases.append(dict(start=t,end=at+HOUR,phases=a.phases,failure=a.failure,
                    failure_at=getattr(a,"failure_at",None),bound_only_failure=a.bound_failure,
                    synchronized_dd_pct=100*a.synced_dd,bounds_drawdown_pct=100*a.challenge_drawdown,
                    funnel=dict(a.funnel),rejections=dict(a.blocked),positions=a.audit["positions"],entries=a.entries))
            out.update(cases=cases,all_starts=curve(cases,end))
            if start<SPLIT<end:
                out.update(train=curve(cases,SPLIT),internal=curve([c for c in cases if c["start"]>=SPLIT],end))
            result=(out["all_starts"]["full"],out["all_starts"]["curve"][30])
        packed(outfile,out)
        return label,stresskey,result
    finally:
        fills.TAKER,fills.SLIP=old


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--window",choices=("benchmark","prior-2024"),required=True)
    args=p.parse_args();window=args.window
    if window=="benchmark":
        ctx,start,end=context(),FIRST,CUT
        cohorts=receipt()["results"][CONTROL]["evaluation"]
    else:
        from reference import REFERENCE
        ctx,start,end=load_prior()
        cohorts=read_json(REFERENCE/"docs/research/crypto-prop-v2-final-20261209/prior-2024.json.gz")["results"][CONTROL]["evaluation"]
    specs,streams=shock(ctx[0],start,end)
    eval_starts=([c["start"] for c in cohorts] if window=="benchmark" else
                 [archive.epoch(f"2024-{m:02}-01") for m in range(1,10)])
    postpass=sorted({c["phases"][1]["passed_at"] for c in cohorts if len(c["phases"])==2})
    global SHARED
    ident=identity()
    ident["mission_code"]={k:v for k,v in ident["mission_code"].items() if k in
        ("reference.py","inputs.py","transfer.py","transfer_data.py","accounts.py","evaluation.py","diagnostic.py","third.py","signals.py","generations.py")}
    from data import checksum
    ident.update(numpy=np.__version__,pandas=pd.__version__,data=checksum(EVIDENCE/("inputs.json" if window=="benchmark" else "prior-2024-manifest.json")))
    SHARED=(*ctx,specs,streams,start,end,eval_starts,postpass,ident)
    chosen={a.name:a for a in ARMS}
    fundjobs=[("F0","incumbent",chosen["F0"]),("rank-cost","incumbent",chosen["F4-rank-cost"]),
              ("fixed050","incumbent",chosen["F3-fixed-50"]),("fixed075","incumbent",chosen["F3-fixed-75"]),
              ("continue-eval","incumbent",chosen["F2-continue-phase2-risk"]),("adaptive","incumbent",chosen["F6-cushion-100"]),
              ("shock-only-adaptive","standalone",chosen["F6-cushion-100"]),
              ("replace-C6-adaptive","replace-C6",chosen["F6-cushion-100"]),
              ("replace-C6-protected","replace-C6",MONTHLY),
              ("replace-C6-accumulate","replace-C6",replace(chosen["F6-cushion-100"],mode="accumulate")),
              ("replace-C6-no-debit","replace-C6",replace(chosen["F6-cushion-100"],mode="shadow")),
              ("replace-C6-reserve-principal","replace-C6",replace(chosen["F6-cushion-100"],reserve=.085)),
              ("replace-C6-immediate-review","replace-C6",replace(chosen["F6-cushion-100"],review_hours=0)),
              ("replace-C6-no-month-lock","replace-C6",replace(chosen["F6-cushion-100"],calendar_lock=False))]
    jobs=[(window,label,"funded",style,"",arm,stress) for label,style,arm in fundjobs
          for stress in (list(STRESSES) if label in ("replace-C6-adaptive","shock-only-adaptive") else ["base","combined"])]
    policies=["phase1","phase2","late","loss_room","giveback"]
    for r in policies+["one-slot","guarded","add"]:
        style="incumbent" if r=="guarded" else "add"
        arm=Arm(r,mode="reference",guarded=True,pause_fix=False,slots=1 if r=="one-slot" else 2)
        jobs.extend((window,"eval-"+r,"evaluation",style,r if r in policies else "",arm,s)
                    for s in ("base","combined"))
    (EVIDENCE/"transfer").mkdir(exist_ok=True)
    with ProcessPoolExecutor(3,mp_context=mp.get_context("fork")) as pool:
        for res in pool.map(replay,jobs):
            print(window,*res,flush=True)


if __name__=="__main__":
    main()

