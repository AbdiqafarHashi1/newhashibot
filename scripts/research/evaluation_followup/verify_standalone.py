"""Verify the standalone cash ledgers, discovery freezes, source revisions and purchases offline."""
import argparse
from collections import Counter
from datetime import datetime, timezone, timedelta
from functools import cache
import gzip
import hashlib
import json
from math import isclose
from pathlib import Path

ROOT=Path(__file__).resolve().parents[3]
OUT=ROOT/"docs/research/crypto-prop-standalone-20261210"
PREV=ROOT/"docs/research/crypto-prop-evaluation-20261210"
DAY=86400
Q=900
COSTS=("base","adverse")
WINDOWS=("train","prior","internal")
counts=Counter()


@cache
def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()


def read(path):
    with (gzip.open(path,"rt") if path.suffix==".gz" else path.open()) as f:
        return json.load(f)


def near(x,y):
    if not isclose(x,y,rel_tol=1e-9,abs_tol=1e-6):
        raise ValueError(f"Numerical discrepancy {x} vs {y}")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def ledger(trades, score, start, end, cost, *, counts_as_trades=True):
    months=Counter()
    for t in trades:
        check(start<=t["signal_at"]<=t["opened"]<=t["ended"]<=end,"Trade outside its window")
        check(t["side"] in (-1,1) and t["fees"]>=0 and t["slippage"]>=0,"Invalid signed trade or costs")
        near(t["cash"],t["gross"]-t["fees"]-t["slippage"]+t["funding"])
        near(t["net"],t["cash"]/250.)
        months[datetime.fromtimestamp(t["ended"],timezone.utc).strftime("%Y-%m")]+=t["net"]
        if "ratchets" in t:
            last=t["stop"]
            for at,stop in t["ratchets"]:
                check(t["opened"]<=at<=t["ended"] and t["side"]*(stop-last)>0,"Trend stop loosened")
                last=stop
        if "fills" in t:
            fills=t["fills"]
            check(t["closed"] and not any(t["residual"].values()),"Open calendar spread in realized P&L")
            check(all(f["known_at"]==f["bar"]+Q and abs(f["filled_units"])*f["lot"]<=.01*f["volume"]+1e-8
                      for f in fills),"Dated participation or timing")
            near(t["gross"],-sum(f["filled_units"]*f["lot"]*f["vwap"] for f in fills))
            near(t["fees"],sum(f["fee"] for f in fills))
            near(t["funding"],sum(r[-1] for r in t["funding_ledger"]))
            for _,qty,mark,rate,cash in t["funding_ledger"]:
                near(cash,-qty*mark*rate)
        if "exits" in t:
            check(t["opened"]==t["signal_at"]+(Q if cost=="adverse" else 0),"Launch entry clock")
            check(t["quantity"]<=.005*t["entry_volume"]+1e-8 and t["quantity"]<=t["requested"]+1e-8,
                  "Launch entry participation")
            check(all(f["quantity"]<=.005*f["volume"]+1e-8 for f in t["exits"]),"Launch exit participation")
            near(sum(f["quantity"] for f in t["exits"]),t["quantity"])
            near(t["gross"],sum(t["side"]*f["quantity"]*(f["raw"]-t["entry_vwap"]) for f in t["exits"]))
            near(t["funding"],sum(r[-1] for r in t["payments"]))
            for at,qty,mark,rate,cash in t["payments"]:
                check(t["opened"]<at<=t["ended"],"Funding outside the position")
                near(cash,-t["side"]*qty*mark*rate)
    check(score["n"]==len(trades) and score["wins"]==sum(t["cash"]>0 for t in trades),"Trade counts")
    for k in ("cash","gross","fees","slippage","funding"):
        near(score[k],sum(t[k] for t in trades))
    near(score["net_r"],sum(months.values()))
    check(set(months)==set(score["months"]),"Monthly coverage")
    for k,total in months.items():
        near(total,score["months"][k])
    near(score["without_best_month"],score["net_r"]-max(months.values(),default=0.))
    if counts_as_trades:
        counts["trade_rows"]+=len(trades)


def verify_studies():
    for prefix in ("","slow-","carry-","clocks-"):
        frozen=read(OUT/(prefix+"freeze.json"))
        check(sha(OUT/(prefix+"train.json.gz"))==frozen["discovery_sha256"],"Discovery freeze digest")
        for window in WINDOWS:
            p=read(OUT/(prefix+window+".json.gz"))
            for key,costs in p["cells"].items():
                for cost,v in costs.items():
                    trades=v["trades"]
                    check(all(b["opened"]>=a["ended"] for a,b in zip(trades,trades[1:])),"Occupied standalone contract")
                    ledger(trades,v["score"],p["start"],p["end"],cost)
            for family,pooled in p["pooled"].items():
                cells={k.split("/")[1]:v for k,v in p["cells"].items() if k.startswith(family+"/")}
                for cost in COSTS:
                    ledger([t for v in cells.values() for t in v[cost]["trades"]],pooled[cost],
                           p["start"],p["end"],cost,counts_as_trades=False)
                if family not in frozen["transfer"]:
                    continue
                if window=="train":
                    valid=lambda v:all(not v[c].get("incomplete") for c in COSTS)
                    whole=all(pooled[c]["cash"]>0 for c in COSTS) and all(valid(v) for v in cells.values())
                    expected=[s for s,v in cells.items() if valid(v) and (whole or all(v[c]["score"]["cash"]>0 for c in COSTS))]
                    check(expected==frozen["transfer"][family],"Changed nominee set "+family)
                else:
                    check(set(cells)==set(frozen["transfer"][family]),"Missing transferred contract "+family)
            for family,selected in frozen["transfer"].items():
                if window!="train":
                    check(all(family+"/"+s in p["cells"] for s in selected),"Missing frozen family")
            if prefix=="slow-":
                rows=read(OUT/f"{window}-yields.json.gz")["decisions"]
                for obs,decision in zip(rows,p["rate_decisions"],strict=True):
                    dt=datetime.fromtimestamp(obs["at"],timezone.utc)
                    check(obs["at"]==decision["at"] and obs["vintage"]==(dt.date()-timedelta(days=1)).isoformat()
                          and all(r[0]<=(dt.date()-timedelta(days=4)).isoformat() for r in obs["rows"]),
                          "Macro observation crossed its information cutoff")
            counts["screens"]+=1
    older=read(OUT/"bnb-history.json.gz")
    check(len(older["monthly_gaps"]["mark_1h"])==192 and len(read(OUT/"bnb-history-mark-days.json"))==8,
          "BNB daily-mark repair coverage")
    for v in older["result"].values():
        for c,row in v.items():
            ledger(row["trades"],row["score"],1609459200,1696118400,c)
    for w in WINDOWS:
        p=read(OUT/f"{w}-fomc.json")
        check(all(p["published"]<m["date"].replace("-","") for m in p["releases"]),"FOMC calendar vintage")


def verify_launch():
    freeze=read(OUT/"listings-freeze.json")
    check(sha(OUT/"listings-train.json.gz")==freeze["discovery_sha256"],"Launch freeze digest")
    corrected=read(OUT/"listings-internal-completed.json.gz")["reconciled"]
    for window in WINDOWS:
        p=read(OUT/f"listings-{window}.json.gz")
        census=read(OUT/f"listings-{window}-census.json.gz")
        check(set(p["cases"])=={r["symbol"] for r in census["launches"]},"Launch census omissions")
        if window=="train":
            check([f for f,v in p["cells"].items() if all(v[c]["score"]["cash"]>0 for c in COSTS)]==freeze["transfer"],
                  "Launch nominee set differs")
        else:
            check(list(p["cells"])==freeze["transfer"],"Launch transfer differs")
        for f,v in p["cells"].items():
            for c,case in v.items():
                priced=case["trades"]
                ledger(priced,case["score"],p["start"],p["end"],c)
                check(len(priced)+len(case["unresolved"])+sum(case["skipped"].values())==
                      sum(f in r["events"] for r in p["cases"].values()),"Dropped launch case")
                if window=="internal":
                    cleared=corrected[f][c]
                    extra=cleared["additional_trades"]
                    check({t["symbol"] for t in extra}=={t["symbol"] for t in case["unresolved"]},"Unresolved listing")
                    ledger(priced+extra,cleared["score"],p["start"],p["end"],c,counts_as_trades=False)
                    counts["trade_rows"]+=len(extra)
                    priced=priced+extra
                for t in priced:
                    event=p["cases"][t["symbol"]]["events"][f]
                    check(event["at"]==t["signal_at"] and event["first"]<event["at"],"Launch signal clock")
                    before=event["first"]-7*DAY if f=="hedge-access" else event["at"]
                    check(any(x[2]+DAY<=before for x in event["cash_witnesses"]),"Cash witness arrived late")
                near(sum(t["matched_btc_cash"] for t in priced),
                     (corrected[f][c] if window=="internal" else case)["matched_btc_cash"])
        counts["screens"]+=1
    pilot=read(OUT/"fixing-pilot.json.gz")
    passed=[]
    for s,v in pilot["cells"].items():
        for c,case in v["costs"].items():
            ledger(case["trades"],case["score"],pilot["start"],pilot["end"],c)
        if all(q["score"]["n"]>=6 and q["score"]["cash"]>0 for q in v["costs"].values()):
            passed.append(s)
    freeze=read(OUT/"fixing-pilot-freeze.json")
    check(passed==freeze["transfer"] and sha(OUT/"fixing-pilot.json.gz")==freeze["discovery_sha256"],"Feasibility gate")
    counts["screens"]+=1


def verify_accounts():
    for w in ("prior","benchmark"):
        dates=read(PREV/f"swing-{w}-guarded-base.json.gz")["cohorts"]["rotating"]
        packet=read(OUT/f"account-{w}.json.gz")
        for costs in packet["results"].values():
            for row in costs.values():
                cases=row["cases"]
                check([c["start"] for c in cases]==dates,"Purchase calendar differs")
                full=fast=failed=0
                for c in cases:
                    prev=c["start"]
                    for phase,h in enumerate(c["phases"]):
                        check(prev<=h["at"]<=packet["end"] and h["liquidation"]+1e-6>=25000*(1.08 if phase==0 else 1.05),
                              "Premature phase credit")
                        prev=h["at"]+3600
                    check(len(c["phases"])<=2 and not (c["failure"] and len(c["phases"])==2),"Invalid terminal state")
                    if len(c["phases"])==2:
                        full+=1
                        fast+=c["phases"][1]["at"]<=c["start"]+30*DAY
                    failed+=bool(c["failure"])
                check((full,fast,failed,len(cases)-full-failed)==tuple(row[k] for k in ("full","by30","failed","unresolved")),
                      "Purchase totals disagree")
                counts["purchases"]+=len(cases)


def archives(node):
    if isinstance(node,list):
        for item in node:
            yield from archives(item)
    elif isinstance(node,dict):
        if node.get("hash_unit")=="archive" or node.get("status")=="missing" and "end_exclusive" in node:
            yield node
        else:
            for item in node.values():
                if isinstance(item,(dict,list)):
                    yield from archives(item)


def check_archives(verify_bytes):
    refs={}
    for path in sorted(OUT.iterdir()):
        if not ("inputs.json" in path.name or "marks.json" in path.name or "mark-days" in path.name):
            continue
        for obj in archives(read(path)):
            a,b=(datetime.fromisoformat(obj[k].replace("Z","+00:00")) for k in ("start","end_exclusive"))
            check(a<b<=datetime(2026,11,1,tzinfo=timezone.utc),"Source reached outside development "+path.name)
            if obj.get("status")=="missing":
                continue
            h=obj["sha256"]
            check(len(h)==64 and all(x in "0123456789abcdef" for x in h),"Invalid source digest")
            refs[h]=ROOT/obj["path"] if obj.get("path") else ROOT/".tmp/mission-a/objects"/h
    if verify_bytes:
        for h,path in refs.items():
            check(sha(path)==h,"Raw source bytes differ "+str(path))
    return len(refs)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cached-archives",action="store_true",help="also hash restored exchange archive bytes")
    args=parser.parse_args()
    manifest={name:digest for digest,name in (line.split("  ",1) for line in (OUT/"SHA256SUMS").read_text().splitlines())}
    check(set(manifest)=={p.name for p in OUT.iterdir() if p.name!="SHA256SUMS"},"Package inventory changed")
    for name,digest in manifest.items():
        check(sha(OUT/name)==digest,"Package checksum for "+name)
        if ".json" in name:
            packet=read(OUT/name)
            if isinstance(packet,dict):
                for file,h in packet.get("identity",{}).get("sources",{}).items():
                    check(sha(ROOT/file)==h,"Source revision for "+file)
    n_sources=check_archives(args.cached_archives)
    verify_studies()
    verify_launch()
    verify_accounts()
    print(f"Verified {len(manifest)} package files, {n_sources} registered archive hashes, {counts['screens']} screen packets, {counts['trade_rows']} costed trade rows and {counts['purchases']} purchase replays.")
