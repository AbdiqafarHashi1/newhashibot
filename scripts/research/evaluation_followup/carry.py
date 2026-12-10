"""Price actual quarterly/perpetual carry and test a separate outright crash-risk signal."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from math import floor
from pathlib import Path

import pandas as pd

from dated_contracts import archive_job, contracts, frame, inputs, mondays
from standalone_data import OUTPUT, PERIODS, Q, bars, manifest
from standalone import DAY, RISK, execute, score
from slow_and_rates import daily_state
from evaluation_replay import HOUR, identity, market, packed, read_json
from data import atomic_json, checksum


def observations(symbol, start, end, spot, dated, tape):
    events=[]
    for at in mondays(start,end):
        expiry=contracts(at)
        if expiry is None:
            events.append(dict(at=at,status="no-maturity"))
            continue
        code=symbol+"_"+datetime.fromtimestamp(expiry,timezone.utc).strftime("%y%m%d")
        books=dated.get(code,{})
        recent=[at-i*Q for i in (4,3,2,1)]
        event=dict(at=at,contract=code,expiry=expiry)
        if any(t not in books or t not in spot for t in recent):
            events.append(dict(event,status="unavailable-contract"))
            continue
        if books[at-Q]["v"]<=0 or spot[at-Q]["v"]<=0 or min(sum(b[t]["quote"] for t in recent) for b in (books,spot))<400000:
            events.append(dict(event,status="insufficient-prior-turnover"))
            continue
        front=spot[at-Q]["c"]
        premium=books[at-Q]["c"]/front-1.
        rates=[(t,r[1]) for t,r in tape.funding[symbol].items() if at-30*DAY<=t<at]
        if not rates or min(t for t,_ in rates)>at-30*DAY+12*HOUR or max(t for t,_ in rates)<at-12*HOUR:
            events.append(dict(event,status="incomplete-funding-history"))
            continue
        days=(expiry-at-HOUR)/DAY
        expected=sum(v for _,v in rates)*days/30
        edge=premium-expected
        events.append(dict(event,status="observable",reference=front,premium=premium,annualized=premium*365/((expiry-at)/DAY),
                           projected_funding=expected,funding_events=len(rates),edge=edge,side=1 if edge>0 else -1))
    return events


def paired_trade(e,symbol,spot,dated,marks,tape,end,adverse):
    fee,slip,extra=(.00075,.001,.0005) if adverse else (.0006,.0005,0.)
    at=e["at"]+(Q if adverse else 0)
    terminal=min(end,e["expiry"])
    close_at=terminal-HOUR
    if at+2*Q>=close_at:
        return "insufficient-time"
    side=e["side"]  # positive holds the perpetual and sells the dated future
    lot=.001 if symbol=="BTCUSDT" else .01
    units=floor((10000/e["reference"])/lot)
    legs={"dated":dated,"perp":spot}
    positions={"dated":0,"perp":0}
    fills=[]
    funding=[]
    gross=fees=friction=carry=0.
    lowest=peak=max_dd=max_gross=0.
    missing_marks=0
    stop_at=None
    parent_size=0

    def fill(leg,want,t,reason):
        nonlocal gross,fees,friction
        if not want:
            return 0
        bar=legs[leg].get(t)
        if not bar or bar["v"]<=0 or bar["quote"]<=0:
            return 0
        raw=bar["quote"]/bar["v"]
        if not bar["l"]*(1-1e-7)<=raw<=bar["h"]*(1+1e-7):
            raise ValueError("Printed participation VWAP outside the traded range")
        available=floor((.01*bar["v"]+1e-10)/lot)
        signed=min(abs(want),available)*(1 if want>0 else -1)
        if not signed:
            return 0
        quantity=signed*lot
        execution=raw*(1+(1 if signed>0 else -1)*(slip+(extra if reason=="stop" else 0.)))
        charge=abs(quantity*execution)*fee
        positions[leg]+=signed
        gross-=quantity*raw
        fees+=charge
        friction+=abs(quantity*(execution-raw))
        fills.append(dict(leg=leg,bar=t,known_at=t+Q,requested_units=want,filled_units=signed,lot=lot,volume=bar["v"],
                          vwap=raw,price=execution,fee=charge,reason=reason))
        return signed

    for t in range(at,terminal,Q):
        if positions["perp"] and t in tape.funding[symbol]:
            rate=tape.funding[symbol][t][1]
            mark=tape.mark[symbol][t]["o"]
            cash=-positions["perp"]*lot*mark*rate
            carry+=cash
            funding.append([t,positions["perp"]*lot,mark,rate,cash])
        closing=stop_at is not None or t>=close_at
        if closing:
            for leg in positions:
                fill(leg,-positions[leg],t,"stop" if stop_at is not None else "scheduled-exit")
        elif t==at:
            parent_size=fill("dated",-side*units,t,"dated-entry")
            if not parent_size:
                return "dated-order-unfilled"
        elif t==at+Q:
            fill("perp",-parent_size,t,"perpetual-hedge")
        elif positions["dated"]+positions["perp"]:
            fill("dated",-(positions["dated"]+positions["perp"]),t,"orphan-unwind")
        if any(positions.values()):
            if all(t in marks[k] for k,v in positions.items() if v):
                marked={k:v*lot*marks[k][t]["c"] for k,v in positions.items() if v}
                equity=gross-fees-friction+carry+sum(marked.values())
                max_gross=max(max_gross,sum(abs(v) for v in marked.values()))
                lowest=min(lowest,equity)
                peak=max(peak,equity)
                max_dd=max(max_dd,peak-equity)
                if equity<=-500 and stop_at is None:
                    stop_at=t+Q
            else:
                missing_marks+=1
        else:
            break
    cash=gross-fees-friction+carry
    closed=not any(positions.values())
    return dict(signal_at=e["at"],opened=at,ended=t+Q,symbol=symbol,contract=e["contract"],side=side,lot=lot,
                gross=gross,fees=fees,slippage=friction,funding=carry,cash=cash if closed else None,
                net=cash/RISK if closed else None,residual=positions,closed=closed,stop_at=stop_at,
                lowest_mark=lowest,max_dd=max(max_dd,peak-cash) if closed else max_dd,
                max_gross_notional=max_gross,missing_marks=missing_marks,fills=fills,funding_ledger=funding)


def run(window):
    meta=inputs(window)
    spot_meta=manifest(window)
    tape,(start,_,end),source=market(window)
    selections=read_json(OUTPUT/"carry-freeze.json")["transfer"] if window!="train" else {}
    mark_path=OUTPUT/f"carry-{window}-perp-marks.json"
    if mark_path.exists():
        mark_objects=read_json(mark_path)
    else:
        jobs=sorted({(r["instrument"].split("_")[0],"markPriceKlines","15m",r["month"]) for r in meta["objects"]})
        with ThreadPoolExecutor(6) as pool:
            mark_objects=list(pool.map(archive_job,jobs))
        atomic_json(mark_path,mark_objects)
    sources=defaultdict(list)
    for r in [*meta["objects"],*mark_objects]:
        if r["status"]=="observed":
            sources[r["instrument"],r["kind"]].append(frame(r))
    def history(frames):
        if not frames:
            return {}
        df=pd.concat(frames).sort_index()
        if df.index.has_duplicates:
            raise ValueError("Duplicate contract bar")
        return df.to_dict("index")
    marks={s:history(v) for (s,kind),v in sources.items() if kind=="markPriceKlines"}
    dated={s:history(v) for (s,kind),v in sources.items() if kind=="klines"}
    cells,clocks={},{}
    for symbol in meta["symbols"]:
        spot=bars(spot_meta,symbol).to_dict("index")
        levels=daily_state(tape,symbol).to_dict("index")
        clocks[symbol]=observations(symbol,start,end,spot,dated,tape)
        for family in ("dated-carry","carry-crash"):
            if window!="train" and symbol not in selections[family]:
                continue
            events=[e for e in clocks[symbol] if e["status"]=="observable" and
                    (abs(e["edge"])>.007 if family=="dated-carry" else e["edge"]>.007 and e["annualized"]>.2)]
            cells[family+"/"+symbol]={}
            for cost in ("base","adverse"):
                available=start
                trades=[]
                incomplete=[]
                blocked=Counter()
                for e in events:
                    t=e["at"]
                    if t<available:
                        blocked["occupied"]+=1
                        continue
                    if family=="dated-carry":
                        code=e["contract"]
                        result=paired_trade(e,symbol,spot,dated[code],{"perp":marks[symbol],"dated":marks.get(code,{})},tape,end,cost=="adverse")
                    else:
                        if t+7*DAY>=end:
                            blocked["insufficient-time"]+=1
                            continue
                        order=dict(at=t,side=-1,stop=spot[t-Q]["c"]+2*levels[t//DAY*DAY]["atr14"],end=t+7*DAY)
                        result=execute(order,symbol,spot,tape,cost=="adverse")
                    if isinstance(result,str):
                        blocked[result]+=1
                        continue
                    if result.get("closed",True):
                        trades.append(result)
                    else:
                        incomplete.append(result)
                        # Keep an unliquidated position occupied for the remainder of this bounded account.
                        break
                    available=result["ended"]
                cells[family+"/"+symbol][cost]=dict(trades=trades,incomplete=incomplete,skipped=dict(blocked),score=score(trades))
    pooled={}
    for family in ("dated-carry","carry-crash"):
        group=[v for k,v in cells.items() if k.startswith(family+"/")]
        if group:
            pooled[family]={c:score([t for v in group for t in v[c]["trades"]]) for c in ("base","adverse")}
    evidence=[Path(__file__),Path(__file__).with_name("dated_contracts.py"),Path(__file__).with_name("standalone.py"),
              Path(__file__).with_name("standalone_data.py"),Path(__file__).with_name("slow_and_rates.py"),OUTPUT/"CARRY.md",
              OUTPUT/f"carry-{window}-inputs.json",OUTPUT/f"{window}-inputs.json",mark_path]
    if window!="train":
        evidence.append(OUTPUT/"carry-freeze.json")
    ident=identity(evidence)
    ident["archive_inputs"]=source
    path=OUTPUT/f"carry-{window}.json.gz"
    packed(path,dict(identity=ident,start=start,end=end,decisions=clocks,cells=cells,pooled=pooled))
    if window=="train":
        frozen={}
        for f in ("dated-carry","carry-crash"):
            group=[(k.split("/")[1],v) for k,v in cells.items() if k.startswith(f+"/")]
            whole=all(pooled[f][c]["cash"]>0 and all(not v[c]["incomplete"] for _,v in group) for c in ("base","adverse"))
            frozen[f]=[s for s,v in group if all(not v[c]["incomplete"] for c in ("base","adverse")) and
                       (whole or all(v[c]["score"]["cash"]>0 for c in ("base","adverse")))]
        atomic_json(OUTPUT/"carry-freeze.json",dict(discovery_sha256=checksum(path),transfer=frozen))
    print(window,[(k,v["base"]["n"],round(v["base"]["cash"],2),round(v["adverse"]["cash"],2)) for k,v in pooled.items()],flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=PERIODS,required=True)
    run(parser.parse_args().window)
