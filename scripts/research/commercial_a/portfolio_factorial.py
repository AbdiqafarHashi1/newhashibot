"""C6 inclusion crossed with the frozen shock sleeve on identical dates and risk budgets."""
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from accounts import Account, ARMS
from diagnostic import summarize
from evaluation import lineup
from reference import FIRST, CUT, EVIDENCE, HOUR, atomic_json, context, identity
from transfer import load_prior, shock, NAME
from crypto_prop_ten_coin import PULLBACK
from data import checksum


class WeekdayReview(Account):
    def payout(self, quotes, field, at, month_end=False):
        before = self.wait_until
        super().payout(quotes, field, at, month_end)
        if before is None and self.wait_until is not None:
            remaining, cursor = self.arm.review_hours, at
            while remaining:
                if datetime.fromtimestamp(cursor, timezone.utc).weekday()<5:
                    remaining-=1
                cursor+=HOUR
            self.wait_until=cursor


def replay(ctx,start,end):
    tape,raw,offers,trail,profile=ctx
    specs,streams=shock(tape,start,end)
    policies={a.name:a for a in ARMS}
    rows={}
    def run(cls,arm,include_c6,add_new):
        r,sig=lineup(raw,offers,streams,(NAME,) if add_new else (),"add")
        if not include_c6:
            r={t:[s for s in signals if s.engine!=PULLBACK] for t,signals in r.items()}
            sig={t:[s for s in signals if s.engine!=PULLBACK] for t,signals in sig.items()}
        a=cls(tape,sig,trail,start,end,"FUNDED",profile=profile,arm=arm,raw=r,sleeves=specs)
        for at in range(start,end,HOUR):
            a.step(at)
            if a.failure:break
        return dict(terminal=summarize(a,start,at+HOUR),events=a.events)
    for policy in ("F3-fixed-50","F6-cushion-100"):
        for c6 in (False,True):
            for new in (False,True):
                rows[f"{policy}/C6={int(c6)}/shock={int(new)}"]=run(Account,policies[policy],c6,new)
    for hours in (8,48):
        arm=replace(policies["F6-cushion-100"],reserve=.085,review_hours=hours)
        for cls in ((Account,) if hours==8 else (Account,WeekdayReview)):
            rows[f"principal/review={hours}/{cls.__name__}"]=run(cls,arm,False,True)
    return rows


if __name__=="__main__":
    results={"benchmark":replay(context(),FIRST,CUT),"prior-2024":replay(*load_prior())}
    atomic_json(EVIDENCE/"portfolio-factorial.json",dict(results=results,policy="two open slots, one alt, 10x cap, 5% target, same risk budget within each quartet",
        timing="48 elapsed hours and 48 Monday-through-Friday UTC hours are sensitivity bounds; actual service calendar unknown",
        inputs={n:checksum(EVIDENCE/n) for n in ("inputs.json","prior-2024-manifest.json","internal-freeze.json")},identity=identity()))
    for name,arms in results.items():
        print(name,[(k,r["terminal"]["payouts"],round(r["terminal"]["net_cash"]),round(r["terminal"]["mean_effective_risk_pct"],3)) for k,r in arms.items()])

