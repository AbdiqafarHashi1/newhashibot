"""Frozen portfolio transfer to the previously studied last quarter of 2023."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import os
from pathlib import Path
from accounts import ARMS, Arm
from data import checksum, month_bounds, materialize
from diagnostic import summarize
from evaluation import curve, lineup, STRESSES
from reference import (EVIDENCE, REFERENCE, STORE, CONTROL, HOUR, archive, atomic_json, claim_usage, identity,
                       raw_lineup, macro_filter, Tape, SYMBOL_UNIVERSE, pinned_inputs, read_json, packed)
from transfer import NAME, RoutedAccount, shock
from crypto_prop_v2_refined import stressed_signals
import crypto_prop_2step_campaign as fills

RAW=STORE/"prior-2023"


def prepare():
    p=REFERENCE/"docs/research/crypto-prop-v2-final-20261209/confirmation-2023.json.gz"
    source=read_json(p)
    claim_usage(STORE,"crypto","2023-06-01T00:00:00Z","2024-01-01T00:00:00Z","development","mission-A-reused-2023-transfer")
    def restore(r):
        a,b=month_bounds(r["month"])
        if not "2023-06"<=r["month"]<="2023-12":raise ValueError("Unregistered month")
        s=r["source"]
        pin=dict(venue="Binance",start=a,end_exclusive=b,sha256=r["sha256"],urls=[s],path=None,hash_unit="archive")
        local=materialize(pin,STORE,fetch=True)
        target=RAW/r["kind"]/s.split("/")[-1]
        target.parent.mkdir(parents=True,exist_ok=True)
        if not target.exists():os.link(local,target)
        if checksum(target)!=r["sha256"]:raise ValueError("Data digest mismatch")
        target.with_suffix(".sha256").write_text(r["sha256"]+"\n")
        return dict(instrument=r["symbol"],kind=r["kind"],start=a,end_exclusive=b,url=s,sha256=r["sha256"])
    with ThreadPoolExecutor(8) as pool:objects=list(pool.map(restore,source["inputs"]))
    atomic_json(EVIDENCE/"prior-2023-manifest.json",dict(owner="A",purpose="frozen portfolio transfer",first_use="earlier PR 285 development",
        market="Binance USD-M fixed ten",start="2023-06-01",warmup_end="2023-10-01",end_exclusive="2024-01-01",entry_horizon_hours=72,
        reference_sha256=checksum(p),objects=objects))
    archive.MONTHS=tuple(sorted({o["month"] for o in source["inputs"]}))
    archive.OUT=RAW
    def cached(path,url):
        if not path.is_file():raise FileNotFoundError(url)
        return path
    archive.retrieve_path=cached
    market,used=archive.load_campaign(SYMBOL_UNIVERSE,variable_funding=True)
    if sorted((r["source"],r["sha256"]) for r in used)!=sorted((r["url"],r["sha256"]) for r in objects):
        raise ValueError("Unexpected 2023 replay inputs")
    return Tape(market,SYMBOL_UNIVERSE),source["results"][CONTROL]


def main():
    tape,ref=prepare()
    start,end=archive.epoch("2023-10-01"),archive.epoch("2024-01-01")
    raw,trail=raw_lineup(tape.trade,start,end)
    inc=macro_filter(tape.trade,raw,SYMBOL_UNIVERSE)
    profile=pinned_inputs()[-1]
    specs,streams=shock(tape,start,end)
    arms={a.name:a for a in ARMS}
    core=arms["F6-cushion-100"]
    out={}
    for scenario in ("base","combined"):
        stress=STRESSES[scenario]
        saved=fills.TAKER,fills.SLIP
        fills.TAKER*=stress.get("commission",1)
        fills.SLIP*=stress.get("slippage",1)
        try:
            for name,policy,style,names,route,stage in [
                ("F0",arms["F0"],"incumbent",(),"","FUNDED"),
                ("core",core,"replace-C6",(),"","FUNDED"),
                ("F7-principal",replace(core,reserve=.085),"replace-C6",(NAME,),"","FUNDED"),
                ("guarded-V2",Arm("guard",guarded=True,mode="reference",pause_fix=False),"incumbent",(),"","PHASE_1"),
                ("loss-room",Arm("loss",guarded=True,mode="reference",pause_fix=False),"add",(NAME,),"loss_room","PHASE_1")]:
                r,s=lineup(raw,inc,streams,names,style)
                r=stressed_signals(r,{"delay_entry":stress.get("delay_entry",0)})
                s=stressed_signals(s,stress)
                paths=[]
                for month in ((10,) if stage=="FUNDED" else (10,11,12)):
                    t=archive.epoch(f"2023-{month:02}-01")
                    a=RoutedAccount(tape,s,trail,t,end,stage,profile=profile,raw=r,arm=policy,sleeves=specs,stress=stress,route=route)
                    for at in range(t,end,HOUR):
                        a.step(at)
                        if a.failure or (stage=="PHASE_1" and a.stage=="FUNDED"):break
                    paths.append(dict(start=t,end=at+HOUR,failure=a.failure,failure_at=getattr(a,"failure_at",None),phases=a.phases,
                        terminal=summarize(a,t,at+HOUR),events=a.events,payouts=a.payouts,positions=a.audit["positions"],entries=a.entries))
                if name=="F0" and scenario=="base" and paths[0]["payouts"]!=ref["continuous"]["payouts"]:
                    raise ValueError("2023 F0 control diverged")
                out[name,scenario]=dict(paths=paths,score=curve(paths,end) if stage=="PHASE_1" else None)
        finally:fills.TAKER,fills.SLIP=saved
    packed(EVIDENCE/"prior-2023-frozen-transfer.json.gz",dict(start=start,end_exclusive=end,market_manifest=checksum(EVIDENCE/"prior-2023-manifest.json"),
        policy_freeze="7e12b77",identity=identity(),results={"/".join(k):v for k,v in out.items()}))
    print([(k,(v["score"]["full"],v["score"]["curve"][30]) if v["score"] else round(v["paths"][0]["terminal"]["net_cash"],2)) for k,v in out.items()])


if __name__=="__main__":
    main()

