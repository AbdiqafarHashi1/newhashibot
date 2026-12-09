"""Previously used calendar transfer of the single frozen 24h OI contraction condition."""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import pandas as pd

from positioning import fetch
from reference import EVIDENCE, STORE, CUT, SPLIT, HOUR, archive, atomic_json, read_json, identity
from data import checksum
from signals import Features
from third import install
from screen import outcomes, metrics
from transfer import load_prior, ShockPanel, NAME


def previous_features():
    ctx,start,end=load_prior()
    tape=ctx[0]
    syms=sorted(tape.symbols)
    clock=np.array(sorted(tape.trade[syms[0]]))
    frame=lambda get:pd.DataFrame({s:[get(s,t) for t in clock] for s in syms},index=clock)
    p={k:frame(lambda s,t:tape.trade[s][t][field]) for k,field in
       (("open","o"),("high","h"),("low","l"),("close","c"))}
    p["mark"]=frame(lambda s,t:tape.mark[s][t]["o"])
    p["rate"]=frame(lambda s,t:tape.funding[s].get(t,(0,np.nan))[1])
    return ShockPanel(clock,syms,p),[start,archive.epoch("2024-05-01"),end]


def test(ft,dates,embargo_first):
    c=next(r for r in read_json(EVIDENCE/"internal-freeze.json")["candidates"] if r["id"]==NAME)
    original=ft.directions(c["family"],c["tier"])
    i,j,_,_=ft.events(c,dates[0],dates[-1])
    jobs=set()
    for k,col in zip(i,j):
        for delta in (600,24*HOUR+600):
            jobs.add((ft.symbols[col],pd.Timestamp(int(ft.clock[k]-delta),unit="s",tz="UTC").date().isoformat()))
    raw=defaultdict(list);refs=[]
    with ThreadPoolExecutor(8) as pool:
        for (s,_),series,record in pool.map(fetch,sorted(jobs)):
            refs.append(record)
            if series is not None:raw[s].append(series)
    observed=pd.DataFrame(False,index=original.index,columns=original.columns)
    contraction=observed.copy()
    agg={s:pd.concat(values).sort_index() for s,values in raw.items()}
    for k,col in zip(i,j):
        s=ft.symbols[col];t=ft.clock[k]-600
        v=agg.get(s)
        if v is None:continue
        now,prev=v.get(t,np.nan),v.get(t-24*HOUR,np.nan)
        if not np.isfinite(now+prev) or min(now,prev)<=0:continue
        observed.iat[k-1,col]=True
        contraction.iat[k-1,col]=np.log(now/prev)<-.01
    results={}
    for key,gate in (("all_observed",observed),("contraction",contraction)):
        ft.directions=lambda family,tier: original.where(gate,0)
        output=[]
        for half,(a,b) in enumerate(zip(dates,dates[1:])):
            lo=a+(72*HOUR if half or embargo_first else 0)
            output.append([outcomes(ft,c,lo,b,stress)[0] for stress in (False,True)])
        results[key]=dict(halves=[metrics(pair[0]) for pair in output],
                          base=metrics(pd.concat([p[0] for p in output])),adverse=metrics(pd.concat([p[1] for p in output])))
    return dict(results=results,sources=refs,window=dates,signal_count=len(i),
                observed=int(observed.to_numpy().sum()),events=sorted(
                    (int(ft.clock[k]),ft.symbols[col]) for k,col in zip(i,j) if contraction.iat[k-1,col]))


if __name__=="__main__":
    (STORE/"positioning").mkdir(exist_ok=True)
    install()
    old,dates=previous_features()
    r={"prior-2024":test(old,dates,False),"internal-2026":test(Features(CUT),[SPLIT,1777593600,CUT],True)}
    current={k:v["results"]["contraction"] for k,v in r.items()}
    passes=[v["base"]["completed"]>=30 and v["adverse"]["net_r"]>0 and min(h["expectancy_r"] for h in v["halves"])>0
            and v["base"]["expectancy_r"]>r[k]["results"]["all_observed"]["base"]["expectancy_r"] for k,v in current.items()]
    atomic_json(EVIDENCE/"positioning-transfer.json",dict(results=r,both_windows_clear_gate=all(passes),
         lag_seconds=600,lookback_hours=24,horizon_hours=72,owner="Mission A",purpose="frozen-entry conditional OI transfer",
         first_use="first local 5-minute OI retrieval on previously used market dates; external exclusivity unknown",
         reference=identity(),parent=checksum(EVIDENCE/"positioning.json")))
    for k,v in current.items():
        print(k,v["base"]["completed"],v["base"]["net_r"],v["adverse"]["net_r"],[h["expectancy_r"] for h in v["halves"]])

