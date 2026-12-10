"""Point-in-time watch and confirmation rules for three separate FX/metal mechanisms."""
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation
from functools import lru_cache
import json
import re
import zipfile

import numpy as np
import pandas as pd

from quotes import CACHE, checksum
from standalone_sources import REPORT, ROOT


def at_local(day, hour, zone):
    return int(pd.Timestamp(f"{day} {hour}", tz=zone).timestamp() // 60)


def prior_days(quotes):
    """Close a dealer day at 17:00 New York and require broad native quote coverage."""
    local = pd.to_datetime(quotes.index, unit="m", utc=True).tz_convert("America/New_York").tz_localize(None)
    dates = local.normalize() + pd.to_timedelta((local.hour >= 17).astype(int), unit="D")
    by_day = quotes.groupby(dates)
    bars = pd.DataFrame({"high": by_day.high.max(), "low": by_day.low.min()})
    slots = pd.DataFrame({"date": dates, "five": quotes.index // 5, "half": local.hour*2 + local.minute//30})
    counts = slots.groupby("date").five.nunique()
    core = slots[slots.half <= 32].groupby("date").half.nunique()
    bars = bars.where((counts >= 250) & core.reindex(bars.index,fill_value=0).eq(33), axis=0)
    bars = bars.reindex(pd.bdate_range(bars.index.min(), bars.index.max()))
    bars["range"] = bars.high - bars.low
    past = bars.shift()
    prior = past["range"].shift().rolling(6)
    past["median7"] = past["range"].rolling(7).median()
    past["narrow"] = past["range"] < prior.min()
    past["wide"] = past["range"] > prior.max()
    past.index = past.index.strftime("%Y-%m-%d")
    return past


def event(rule, symbol, day, watch, at, side, bar, risk, target, hold, session, extra):
    if risk <= 0 or not np.isfinite(risk):
        raise ValueError("Non-positive initial risk")
    ref = float(bar.ask_close if side == 1 else bar.close)
    return dict(identity=f"{rule}:{symbol}:{at}:{side}", key=rule, rule=rule, symbol=symbol, day=day,
                watch=int(watch), at=int(at), side=int(side), entry=ref, risk=float(risk),
                stop=ref-side*risk,target_price=ref+side*target*risk,target=target,hold=hold,
                session=session,score=-float(bar.ask_close-bar.close)/risk,features=extra)


def range_signals(panel, symbol, history):
    group = "gold" if symbol == "XAUUSD" else "fx"
    arms = {f"{group}_nr7": [], f"{group}_wr7_control": []}
    reasons = Counter()
    bars = panel.bars(symbol,30)
    for d in panel.daily:
        if d not in history.index or not np.isfinite(history.at[d,"median7"]):
            reasons["incomplete_prior_week"] += 1
            continue
        h = history.loc[d]
        if not h.narrow and not h.wide:
            reasons["ordinary_range"] += 1
            continue
        rule = f"{group}_nr7" if h.narrow else f"{group}_wr7_control"
        first, last = [at_local(d,t,"Europe/London") for t in ("07:00","14:00")]
        reasons[rule+"_watches"] += 1
        for at in range(first,last+1,30):
            if at not in bars.index or at-30 not in bars.index:
                continue
            b=bars.loc[at]
            previous=bars.at[at-30,"close"]
            if not np.isfinite(previous+b.close+b.ask_close):
                continue
            side = 1 if previous<=h.high<b.close else -1 if previous>=h.low>b.close else 0
            if side:
                watch = at_local(d,"00:00","Europe/London")
                arms[rule].append(event(rule,symbol,d,watch,at,side,b,h["range"]/2,2.,240,"London",
                    {"prior_high":h.high,"prior_low":h.low,"prior_median_range":h.median7,
                     "previous_close":previous,"confirmation_close":b.close}))
                reasons[rule+"_confirmed"] += 1
                break
        else:
            reasons[rule+"_expired"] += 1
    return arms,dict(reasons)


def curves(phase):
    manifest=json.loads((REPORT/f"{phase}-curve-inputs.json").read_text())
    columns={}
    for expiry,r in manifest.items():
        if "sha256" not in r:
            continue
        path=ROOT/"vx"/r["filename"]
        if checksum(path)!=r["sha256"]:
            raise ValueError("CFE source revision")
        table=pd.read_csv(path)
        date=pd.Timestamp(expiry)
        label=date.strftime("(%b %Y)")
        if (not table["Futures"].str.endswith(label).all() or table["Trade Date"].max()!=expiry
                or table["Trade Date"].duplicated().any()):
            raise ValueError("Unexpected VX expiry, contract or duplicate date")
        table=table.set_index("Trade Date").sort_index()
        columns[expiry]=table.Settle.where((table.Settle>0)&(table["Total Volume"]>0))
    return pd.DataFrame(columns).sort_index().dropna(how="all")


def curve_state(curve, watch):
    local=pd.Timestamp(watch*60,unit="s",tz="UTC").tz_convert("America/New_York")
    today=local.strftime("%Y-%m-%d")
    prior=curve[(curve.index<today)|((curve.index==today)&(local.hour>=18))]
    if len(prior)<5:
        return None
    # The last completed settlement session is a full additional publication embargo.
    used=prior.iloc[:-1]
    last=used.index[-1]
    if (local.tz_localize(None).normalize()-pd.Timestamp(last)).days>7:
        return None
    contracts=sorted(c for c in curve if (pd.Timestamp(c)-pd.Timestamp(last)).days>=7)[:2]
    if len(contracts)!=2:
        return None
    history=used[contracts].iloc[-4:]
    if history.isna().any().any() or (pd.Timestamp(last)-pd.Timestamp(history.index[0])).days>8:
        return None
    ratio=history.iloc[:,0]/history.iloc[:,1]
    return {"settlement_day":last,"baseline_day":history.index[0],"embargo_session":prior.index[-1],
            "front":contracts[0],"second":contracts[1],"ratio":float(ratio.iloc[-1]),
            "prior_ratio":float(ratio.iloc[0]),"change":float(ratio.iloc[-1]/ratio.iloc[0]-1)}


def carry_signals(panel, history, curve):
    arms={"carry_curve":[],"carry_mirror_control":[]}
    reasons=Counter()
    bars=panel.bars("AUDJPY",5)
    for d in panel.daily:
        at=at_local(d,"09:30","Asia/Tokyo")
        info=curve_state(curve,at)
        median=history.at[d,"median7"] if d in history.index else np.nan
        if info is None or not np.isfinite(median) or at not in bars.index or not np.isfinite(bars.at[at,"close"]):
            reasons["missing_context"]+=1
            continue
        if abs(info["change"])<.015:
            reasons["below_curve_change"]+=1
            continue
        side=-1 if info["change"]>0 else 1
        for rule,direction in (("carry_curve",side),("carry_mirror_control",-side)):
            arms[rule].append(event(rule,"AUDJPY",d,at-5,at,direction,bars.loc[at],.45*median,2.,480,"Tokyo",
                                   {**info,"prior_median_range":median}))
        reasons["confirmed"]+=1
    return arms,dict(reasons)


FIELDS = ["Dissemination Identifier","Original Dissemination Identifier","Action type","Event type","Event timestamp",
          "Execution Timestamp","First exercise date","Expiration Date","UPI FISN","Package indicator","Strike Price",
          "Strike price notation","Strike price currency/currency pair","Notional currency-Leg 1","Notional currency-Leg 2",
          "Notional amount-Leg 1","Notional amount-Leg 2"]


def notional(record):
    for leg in (1,2):
        if record[f"Notional currency-Leg {leg}"]=="EUR":
            raw=record[f"Notional amount-Leg {leg}"].replace(",","").strip()
            if re.fullmatch(r"\d+(?:\.\d+)?\+?",raw):
                return Decimal(raw.rstrip("+"))
    return None


def edition(row):
    path=CACHE/"fx-options"/row["filename"]
    if checksum(path)!=row["sha256"]:
        raise ValueError("DTCC edition changed")
    with zipfile.ZipFile(path) as z:
        if z.namelist()!=[path.stem+".csv"]:
            raise ValueError("Unexpected daily CFTC CSV")
        with z.open(z.namelist()[0]) as f:
            raw=pd.read_csv(f,usecols=FIELDS,dtype=str,keep_default_na=False)
    # No lifecycle fact from a future event can enter an already issued edition.
    issued=pd.Timestamp(row["modified_ms"],unit="ms",tz="UTC")
    stamps = pd.to_datetime(raw["Event timestamp"],format="mixed",utc=True,errors="coerce")
    raw=raw[stamps.notna() & (stamps<=issued)]
    linked=raw[raw["Action type"]!="NEWT"]
    changed=set(linked["Original Dissemination Identifier"])|set(linked["Dissemination Identifier"])
    changed.discard("")
    mask=(raw["Action type"].eq("NEWT") & raw["Event type"].eq("TRAD") & raw["Original Dissemination Identifier"].eq("")
          & raw["Strike price currency/currency pair"].eq("EUR/USD") & raw["Strike price notation"].eq("1")
          & raw["UPI FISN"].isin(["NA/O Van Put EUR USD","NA/O Van Call EUR USD"])
          & raw["Package indicator"].str.strip().str.casefold().eq("false")
          & raw["First exercise date"].eq(raw["Expiration Date"]))
    fresh=raw[mask]
    executed=pd.to_datetime(fresh["Execution Timestamp"],format="mixed",utc=True,errors="coerce")
    offers=[]
    for rec in fresh[executed.notna() & (executed<=issued)].to_dict("records"):
        amount=notional(rec)
        try:
            strike=Decimal(rec["Strike Price"])
        except InvalidOperation:
            continue
        if strike.is_finite() and strike>0 and amount and amount>0 and rec["Dissemination Identifier"]:
            offers.append((rec["Dissemination Identifier"],rec["Expiration Date"],strike,amount))
    return changed,offers


def concentrations(reports, day):
    changed=set().union(*(r[0] for r in reports))
    prints={}
    for _,rows in reports:
        for identity,expiry,strike,amount in rows:
            if expiry!=day:
                continue
            if identity in prints and prints[identity]!=(strike,amount):
                changed.add(identity)
            prints[identity]=(strike,amount)
    levels=defaultdict(list)
    for identity,(strike,amount) in prints.items():
        if identity not in changed:
            levels[strike].append((identity,amount))
    return {strike:(len(v),sum(a for _,a in v),sorted(i for i,_ in v)) for strike,v in levels.items()}


def pin_signals(panel, history, phase):
    manifest=json.loads((REPORT/f"{phase}-options-inputs.json").read_text())
    @lru_cache(maxsize=6)
    def book(date):
        return edition(manifest[date])
    bars=panel.bars("EURUSD",5)
    arms={"option_pin":[],"option_mirror_control":[]}
    reasons=Counter()
    observations=[]
    for d in panel.daily:
        watch=at_local(d,"08:55","America/New_York")
        at=watch+5
        days=pd.bdate_range(end=pd.Timestamp(d)-pd.offsets.BDay(),periods=5).strftime("%Y-%m-%d").tolist()
        audit={"date":d,"watch":watch,"editions":days}
        observations.append(audit)
        available=all(manifest.get(date,{}).get("sha256") and manifest[date].get("modified_ms")
                      and manifest[date]["modified_ms"]<=watch*60000 for date in days)
        if not available:
            audit["state"]="missing_or_late_publication"
        elif (d not in history.index or not np.isfinite(history.at[d,"median7"])
              or not {watch,at}<=set(bars.index) or not np.isfinite(bars.at[watch,"close"]+bars.at[at,"close"])):
            audit["state"]="missing_dealer_context"
        else:
            levels=concentrations([book(date) for date in days],d)
            median=history.at[d,"median7"]
            b,c=bars.loc[watch],bars.loc[at]
            mid=(b.close+b.ask_close)/2
            targets=[(-amount,abs(float(k)-mid),k,n,ids) for k,(n,amount,ids) in levels.items()
                     if n>=2 and amount>=50_000_000 and .15*median<=abs(float(k)-mid)<=.80*median]
            audit["qualifying_levels"]=len(targets)
            if not targets:
                audit["state"]="no_qualifying_strike"
            else:
                negative_amount,_,strike,n,ids=min(targets)
                strike=float(strike)
                side=1 if strike>mid else -1
                close=(c.close+c.ask_close)/2
                ref=c.ask_close if side==1 else c.close
                distance=side*(strike-ref)
                facts={"strike":strike,"gross_eur_lower_bound":float(-negative_amount),"print_ids":ids,"count":n,
                       "prior_median_range":median,"watch_mid":mid,"confirm_mid":close,
                       "latest_publication_ms":max(manifest[x]["modified_ms"] for x in days)}
                audit.update(facts)
                if side*(close-mid)<=0 or distance<=0 or side*(strike-close)<=0:
                    audit["state"]="failed_confirmation"
                else:
                    audit["state"]="confirmed"
                    for rule,direction in (("option_pin",side),("option_mirror_control",-side)):
                        arms[rule].append(event(rule,"EURUSD",d,watch,at,direction,c,distance/1.5,1.5,60,"New York",facts))
        reasons[audit["state"]]+=1
    return arms,dict(reasons),observations
