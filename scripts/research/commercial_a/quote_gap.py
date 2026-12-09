"""Portfolio sensitivity to the worst observed one-second stop shortfall in the small L1 sample."""
from dataclasses import replace
from reference import CONTROL, FIRST, CUT, EVIDENCE, HOUR, context, identity, receipt, read_json, atomic_json, archive
from accounts import Arm, ARMS
from diagnostic import summarize
from evaluation import curve, lineup
from transfer import load_prior, shock, NAME, RoutedAccount
from data import checksum
import crypto_prop_2step_campaign as fills


def replay(ctx,start,end,starts,extra):
    tape,raw,inc,trail,profile=ctx
    specs,streams=shock(tape,start,end)
    risk=next(a for a in ARMS if a.name=="F6-cushion-100")
    stress={"stop_extra":extra}
    result={}
    for label,stage,policy,style,names,route in (
        ("guarded-V2","PHASE_1",Arm("guard",mode="reference",guarded=True,pause_fix=False),"incumbent",(),""),
        ("loss-room","PHASE_1",Arm("route",mode="reference",guarded=True,pause_fix=False),"add",(NAME,),"loss_room"),
        ("C1+C2","FUNDED",risk,"replace-C6",(),""),
        ("F7-principal","FUNDED",replace(risk,reserve=.085),"replace-C6",(NAME,),"")):
        raw_stream,offers=lineup(raw,inc,streams,names,style)
        paths=[]
        for first in (starts if stage=="PHASE_1" else (start,)):
            a=RoutedAccount(tape,offers,trail,first,end,stage,profile=profile,arm=policy,raw=raw_stream,sleeves=specs,
                            stress=stress,route=route)
            for at in range(first,end,HOUR):
                a.step(at)
                if a.failure or (stage=="PHASE_1" and a.stage=="FUNDED"):break
            paths.append(dict(start=first,end=at+HOUR,phases=a.phases,failure=a.failure,failure_at=getattr(a,"failure_at",None),
                              terminal=summarize(a,first,at+HOUR),payouts=a.payouts,events=a.events))
        result[label]=dict(paths=paths,all_purchases=curve(paths,end) if stage=="PHASE_1" else None)
    return result


if __name__=="__main__":
    samples=read_json(EVIDENCE/"exit-quotes.json")["samples"]
    slip=max(x["observed_after_touch_ms"]["1000"]["signed_shortfall_bps"]/10000 for x in samples
             if x.get("expected")=="stop" and "1000" in x.get("observed_after_touch_ms",{}))
    extra=max(0.,slip-fills.SLIP)
    orig=[c["start"] for c in receipt()["results"][CONTROL]["evaluation"]]
    out={"benchmark":replay(context(),FIRST,CUT,orig,extra),
         "prior-2024":replay(*load_prior(),[archive.epoch(f"2024-{m:02}-01") for m in range(1,10)],extra)}
    atomic_json(EVIDENCE/"quote-gap-sensitivity.json",dict(results=out,observed_total_bps=slip*10000,extra_stop_bps=extra*10000,
        treatment="uniform adverse native stop execution sensitivity from two touched stop events, no inferred probability",
        quotes=checksum(EVIDENCE/"exit-quotes.json"),identity=identity()))
    print({w:{k:(v["all_purchases"]["full"],v["all_purchases"]["curve"][30]) if v["all_purchases"] else
                round(v["paths"][0]["terminal"]["net_cash"],2) for k,v in arms.items()} for w,arms in out.items()})

