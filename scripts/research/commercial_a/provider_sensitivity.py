"""Reproduce the known synchronized minute guard and isolate CFT's published commission."""
from dataclasses import replace
from reference import (CONTROL, GUARDED, CAPITAL, DAY, FIRST, CUT, EVIDENCE, HOUR, REFERENCE, STORE, FinalCampaign,
                       ARMS, archive, atomic_json, claim_usage, context, read_json, receipt)
from data import materialize, checksum
from signals import archived
from transfer import NAME, load_prior, shock
from accounts import MONTHLY, Account
from evaluation import curve,lineup,post
import crypto_prop_2step_campaign as fills
import pandas as pd


def targeted_clock():
    source=read_json(REFERENCE/"docs/research/crypto-prop-v2-final-20261209/prior-2024.json.gz")
    rows=source["minute_inputs"]
    market={}
    for r in rows:
        d=pd.Timestamp(r["date"],tz="UTC");a,b=d.isoformat(),(d+pd.Timedelta(days=1)).isoformat()
        claim_usage(STORE,"crypto",a,b,"development","mission-A-minute-guard")
        req=dict(venue="Binance",start=a,end_exclusive=b,sha256=r["sha256"],path=None,hash_unit="archive",urls=[r["source"]])
        frame=archived(materialize(req,STORE,fetch=True))
        values={}
        for t,o,h,l,c,*_ in frame.itertuples(index=False,name=None):
            values[int(t)//1000]=dict(o=o,h=h,l=l,c=c)
        if sorted(values)!=list(range(int(d.timestamp()),int(d.timestamp())+DAY,60)):
            raise ValueError("Minute coverage missing")
        for t,value in values.items():
            market.setdefault(r["symbol"],{}).setdefault(t,{})[r["kind"]]=value
    minutes={s:{t:(v["klines"],v["markPriceKlines"]) for t,v in by.items()} for s,by in market.items()}
    (tape,raw,offers,trail,profile),_,_=load_prior()
    start=archive.epoch("2024-04-01");midnight=archive.epoch("2024-06-12")
    cfg=ARMS[GUARDED]
    a=FinalCampaign(tape,offers,trail,start,midnight+DAY,"PHASE_1",profile=profile,**cfg,minutes=minutes,extension={},stress={})
    for at in range(start,midnight+DAY,HOUR):
        a.step(at)
        if at==midnight:
            legs=[x for x in a.trades if midnight<x["closed"]<=midnight+HOUR]
            new=[x for x in a.entries if x["at"]==midnight]
            if legs or new:
                raise ValueError("Targeted no-book-change reset comparison invalid")
            anchor=a.day_open
    ref=next(c for c in source["results"][GUARDED]["evaluation"] if c["start"]==start)
    event=next(e for e in a.guard_events if e["at"]//DAY==midnight//DAY and e["source"].startswith("minute"))
    expected=next(e for e in ref["guard_events"] if e["at"]==event["at"])
    if any(abs(event[k]-expected[k])>1e-6 for k in ("day_open","value","filled_balance")) or event["symbols"]!=expected["symbols"]:
        raise ValueError("Minute guard diverged")
    return dict(inputs=rows,event=event,reference_0000=anchor,published_0005_booked_balance=anchor,
                firm_daily_floor=.95*anchor,internal_350_floor=.965*anchor,first_hour_new_entries=len(new),
                first_hour_intrabar_exit_legs=len(legs),basis="same booked balance through 00:05 on this date")


def main():
    minute=targeted_clock()
    tape,raw,inc,trail,profile=context()
    specs,streams=shock(tape,FIRST,CUT)
    source=receipt()["results"][CONTROL]["evaluation"]
    funded={};ev={}
    for rate in (.0006,.000325):
        old=fills.TAKER
        fills.TAKER=rate
        try:
            for style in ("incumbent","add","replace-C6"):
                new=() if style=="incumbent" else (NAME,)
                raw_offers,offers=lineup(raw,inc,streams,new,style)
                policy=replace(MONTHLY,name="published-fee-sensitivity",sizing="cushion",risk=.01)
                if style!="add":
                    funded[str(rate),style]=post(tape,raw_offers,offers,trail,profile,specs,FIRST,CUT,policy,post_pass=False)["terminal"]
                if style=="replace-C6":continue
                cases=[]
                for template in source:
                    t=template["start"]
                    a=Account(tape,offers,trail,t,CUT,"PHASE_1",profile=profile,arm=replace(MONTHLY,mode="reference",guarded=True,pause_fix=False),
                              raw=raw_offers,sleeves=specs)
                    for at in range(t,CUT,HOUR):
                        a.step(at)
                        if a.failure or a.stage=="FUNDED":break
                    cases.append(dict(start=t,phases=a.phases,failure=a.failure,failure_at=getattr(a,"failure_at",None)))
                ev[str(rate),style]=curve(cases)
        finally:
            fills.TAKER=old
    atomic_json(EVIDENCE/"provider-sensitivity.json",dict(clock=minute,commission_only={
        "funded":{"/".join(k):v for k,v in funded.items()},"evaluation":{"/".join(k):v for k,v in ev.items()}},
        scope="CFT Terminal 3.25 bps fee sensitivity on Binance marks, funding, slippage and 10x reference exposure; exact 00:05 audit on one observed day",
        implementation_sha256=checksum(__import__("pathlib").Path(__file__))))
    print(minute["event"],[(k,v["full"],v["curve"][30]) for k,v in ev.items()])


if __name__=="__main__":
    main()

