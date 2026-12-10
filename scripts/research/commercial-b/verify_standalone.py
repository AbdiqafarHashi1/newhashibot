"""Independently reconcile retained standalone fills, execution costs, funding and input pins."""
import argparse
from datetime import date, timedelta
import math
from pathlib import Path

from acquire import HERE, checksum, read_json
from panel import FIVE, load_panel, stamp
from profit_first import book
from verify_evidence import verify_stats


def verify_forced(path,store):
    evidence=book(path.name)
    for name,digest in evidence["sources"].items():
        source=Path(__file__).with_name(name) if name.endswith(".py") else HERE/name
        assert checksum(source)==digest
    inputs=[r for r in evidence["inputs"] if r["status"]=="verified"]
    books={}
    if store:
        for r in inputs:
            raw=store/"forced-orders"/f"{r['date']}-{r['symbol']}.csv.gz"
            assert raw.stat().st_size==r["bytes"] and checksum(raw)==r["sha256"]
        books[False]=load_panel(store,"2025-08-01" if path.name=="forced-pilot.json.gz" else "2025-12-01")
        if any(r["date"]>="2025-12-01" for r in inputs):
            later=read_json(HERE/"spot-flow-inputs.json")["later"]
            books[True]=load_panel(store,"2026-03-01",{**later,"archives":[r for r in later["archives"] if r["kind"]!="spot"]})
    events={e["signal_id"]:e for e in evidence["events"]}
    positions=[events[k] for k in evidence["accepted"]]
    assert len(positions)==len(set(evidence["accepted"]))
    assert len(events)==len(positions)+sum(evidence["rejections"].values())
    for key,arm in evidence["arms"].items():
        lag,fee=key.split("/")
        cost=int(fee[:-3])
        values=[]
        for e in positions:
            fill=e["arrivals"][lag[:-1]]
            if "net_r" not in fill:
                continue
            at=fill["arrival_local_us"]//1000
            closed=fill["closed_local_us"]//1000
            risk=abs(e["price"]-e["stop"])
            gross=e["side"]*(fill["exit"]-fill["entry"])/risk
            assert math.isclose(fill["gross_r"],gross,abs_tol=1e-10)
            total=(fill["entry"]+fill["exit"])/risk
            assert math.isclose(fill["net_r"]["5"]-fill["net_r"]["15"],.001*total,abs_tol=1e-10)
            if store:
                tape=books[at>=stamp("2025-12-01")]
                start,finish=(at-tape.start)//FIVE,(closed-tape.start)//FIVE
                funding=tape.funding[e["symbol"]][start+1:finish+1].sum()*e["side"]/risk
                assert math.isclose(gross-funding-cost/10000*total,fill["net_r"][str(cost)],abs_tol=1e-10)
            values.append(dict(gross_r=fill["net_r"][str(cost)],funding_r=0.,side_notional_r=0.))
        verify_stats(values,arm,0)
    return len(evidence["arms"]),len(inputs)


def verify(store=None):
    files=[]; panels=0
    for stage in ("development","transfer"):
        for family in ("dated","issue"):
            name=f"{family}-{stage}-inputs.json"
            source=read_json(HERE/name)
            r=book(f"{family}-{stage}.json.gz")
            assert checksum(HERE/name)==r.get("input_sha256",r.get("inputs_sha256"))
            files.extend(source["objects"])
            assert source["protocol_sha256"]==checksum(HERE/"NEW-EDGES.md")
            if family=="dated":
                for key,summary in r["arms"].items():
                    values=[]
                    for case in r["cases"]:
                        row=case.get("arms",{}).get(key,{})
                        if "net_dollars" not in row:
                            continue
                        actual=row["spot_exit"]-row["spot_entry"]+row["future_entry"]-row["future_exit"]-row["total_fees"]-row["financing"]
                        assert math.isclose(actual,row["net_dollars"],abs_tol=1e-8)
                        assert math.isclose(actual/row["gross_capital"],row["capital_return"],abs_tol=1e-12)
                        values.append(dict(gross_r=actual/case["setup"]["risk_dollars_per_unit"],funding_r=0.,side_notional_r=0.))
                    verify_stats(values,summary,0)
                    panels+=1
            else:
                ids=[(e["symbol"],e["family"]) for e in r["events"]]
                assert len(ids)==len(set(ids))
                assert len(r["catalog"])==len(source["first_observed"])
                for rule,arms in r["stats"].items():
                    selected=[e for e in r["events"] if e["family"]==rule]
                    for key,metrics in arms.items():
                        lag,cost=key.split("/")
                        chosen=[e["arrivals"][lag[:-1]] for e in selected]
                        verify_stats(chosen,metrics,int(cost[:-3]))
                        assert math.isclose(sum(metrics["monthly_r"].values()),metrics["net_r"],abs_tol=1e-9)
                        panels+=1
    records=["chain-BTC-development.json.gz","chain-ETH-prefix.json.gz","reopening-development.json.gz",
             "benchmark-development.json.gz","intraday-pilot.json.gz","value-trap-screen.json.gz"]
    records.extend(p.name for p in HERE.glob("chain-ETH-prefix-*.json.gz"))
    for followup in ("benchmark-transfer.json.gz","intraday-followup.json.gz","value-trap-later.json.gz","chain-ETH-development.json.gz"):
        if (HERE/followup).exists():
            records.append(followup)
    for file in records:
        data=book(file)
        for name,digest in data["sources"].items():
            if name=="rule_sha256":
                path=Path(__file__).with_name("reopening.py")
            elif name.endswith(".py"):
                path=Path(__file__).with_name(name)
            else:
                path=HERE/name
            assert checksum(path)==digest
        for results in data.get("rules",data.get("assets",data.get("windows",{}))).values():
            for key,arm in results["arms"].items():
                lag,cost=key.split("/")
                entries=results.get("entries",results.get("events",[]))
                fills=[e["arrivals"][lag[:-1]] for e in entries]
                verify_stats(fills,arm,int(cost[:-3]))
                assert math.isclose(sum(arm["monthly_r"].values()),arm["net_r"],abs_tol=1e-8)
                if "daily_closed_by_admission" in arm:
                    daily=arm["daily_closed_by_admission"]
                    assert set(daily)==set(data["days"]) and sum(daily.values())==arm["completed"]
                    assert math.isclose(arm["closed_per_day"],arm["completed"]/len(daily))
                    for entry,fill in zip(entries,fills):
                        assert entry["watch_at"]<=entry["at"]<entry["deadline"]
                        assert entry["side"]*(entry["target"]-entry["entry"])>0
                        assert entry["side"]*(entry["entry"]-entry["stop"])>0
                        if "gross_r" in fill:
                            assert entry["entry_min"]<=fill["entry"]<=entry["entry_max"]
                            assert entry["at"]<=fill["filled_at"]<fill["until"]<=entry["deadline"]
                panels+=1
    first=date(2022,10,1)
    requested={(first+timedelta(days=i)).isoformat() for i in range((date(2025,1,1)-first).days)}
    previous_days={}
    for path in [HERE/"chain-ETH-verified-blocks.json.gz", *sorted(HERE.glob("chain-ETH-blocks-*.json.gz"))]:
        partial=book(path.name)
        current={d["day"]:d for d in partial["days"]}
        assert current.keys()>=previous_days.keys() and all(current[k]==v for k,v in previous_days.items())
        assert partial["requested"]==len(requested)==len(partial["days"])+len(partial["missing_days"])
        assert sorted(requested-current.keys())==partial["missing_days"] and partial["first_missing"]==partial["missing_days"][0]
        for day,d in current.items():
            assert d["last"]-d["first"]+1==d["blocks"] and int(d["burn_wei"])>0
            prev=current.get((date.fromisoformat(day)-timedelta(days=1)).isoformat())
            assert not prev or prev["last"]+1==d["first"]
        previous_days=current
    hashes={r["sha256"] for r in files if r["status"]=="verified"}
    if store:
        for identifier in hashes:
            assert checksum(store/"objects"/identifier)==identifier
    forced_files=0
    for path in sorted(HERE.glob("forced-*.json.gz")):
        arms,files_checked=verify_forced(path,store)
        panels+=arms
        forced_files+=files_checked
    print("Verified",panels,"standalone cost/delay summaries and",len(hashes),"distinct archive identities;",
          forced_files,"forced-order files;",sum(d["blocks"] for d in previous_days.values()),"Ethereum blocks in the latest saved checkpoint.")


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--store",type=Path)
    verify(p.parse_args().store)
