"""Independently reconcile retained standalone fills, execution costs, funding and input pins."""
import argparse
from datetime import date
import math
from pathlib import Path

from acquire import HERE, checksum, read_json
from profit_first import book
from verify_evidence import verify_stats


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
    for file in ("chain-BTC-development.json.gz","chain-ETH-prefix.json.gz","reopening-development.json.gz"):
        data=book(file)
        for name,digest in data["sources"].items():
            path=Path(__file__).with_name("reopening.py") if name=="rule_sha256" else HERE/name
            assert checksum(path)==digest
        for results in data.get("rules",data.get("assets",{})).values():
            for key,arm in results["arms"].items():
                lag,cost=key.split("/")
                records=[e["arrivals"][lag[:-1]] for e in results.get("entries",results.get("events",[]))]
                verify_stats(records,arm,int(cost[:-3]))
                panels+=1
    partial=book("chain-ETH-verified-blocks.json.gz")
    assert partial["requested"]==len(partial["days"])+len(partial["missing_days"])
    prev=None
    for d in partial["days"]:
        assert d["last"]-d["first"]+1==d["blocks"] and int(d["burn_wei"])>0
        if prev and prev["day"]<d["day"] and prev["last"]+1!=d["first"]:
            assert (date.fromisoformat(d["day"])-date.fromisoformat(prev["day"])).days>1
        prev=d
    hashes={r["sha256"] for r in files if r["status"]=="verified"}
    if store:
        for identifier in hashes:
            assert checksum(store/"objects"/identifier)==identifier
    print("Verified",panels,"standalone cost/delay summaries and",len(hashes),"distinct archive identities;",
          sum(d["blocks"] for d in partial["days"]),"Ethereum blocks in the saved checkpoint.")


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--store",type=Path)
    verify(p.parse_args().store)
