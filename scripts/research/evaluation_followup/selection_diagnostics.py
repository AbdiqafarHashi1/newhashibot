"""Attribute ranking decisions on common, resolved collisions without changing a policy."""
import json
from collections import defaultdict
from statistics import median

from purchase_coverage import OUT, read, sha


def calculate():
    summary={}
    for window in ("benchmark","prior"):
        common_file=OUT/f"adaptive-{window}-decisions.json.gz"
        native_file=OUT/f"adaptive-native-{window}-decisions.json.gz"
        common=read(common_file)
        native=read(native_file)
        labels=defaultdict(list)
        for r in native["labels"]:
            labels[r["created"]].append(r)
        periods=({"2025":(1735689600,1767225600),"2026":(1767225600,1793491200)}
                 if window=="benchmark" else {"2024":(1704067200,1727740800)})
        for period,(start,end) in periods.items():
            outcomes=defaultdict(list)
            abstentions=defaultdict(int)
            offered=complete=0
            for first,second in zip(common["records"],native["records"],strict=True):
                at=first["at"]
                if not start<=at<end or len(first["candidates"])<2:
                    continue
                offered+=1
                if second["at"]!=at:
                    raise ValueError("Decision clocks differ")
                entries=labels[at]
                if any((r["symbol"],r["engine"],r["side"])!=(e["symbol"],e["engine"],e["side"])
                       for r,e in zip(entries,first["candidates"],strict=True)):
                    raise ValueError("Shadow labels do not identify the original offers")
                if any(r["published"] is None or r["published"]>end for r in entries):
                    continue
                complete+=1
                control=entries[0]["net"]/entries[0]["risk"]
                for policy,rank in {**first["indices"],**second["ranks"]}.items():
                    if not rank:
                        abstentions[policy]+=1
                        continue
                    selected=entries[rank[0]]
                    ret=selected["net"]/selected["risk"]
                    outcomes[policy].append((rank[0]!=0,ret-control,ret))
            rows={}
            for policy,decisions in outcomes.items():
                changed=[delta for swap,delta,_ in decisions if swap]
                rows[policy]=dict(decided=len(decisions),abstained=abstentions[policy],top_changed=len(changed),
                    improved=sum(x>1e-9 for x in changed),worsened=sum(x< -1e-9 for x in changed),
                    mean_top_r=sum(v for _,_,v in decisions)/len(decisions),
                    mean_change_r=sum(changed)/len(changed) if changed else None,
                    median_change_r=median(changed) if changed else None)
            summary[period]=dict(collisions=offered,all_offers_settled=complete,policies=rows,
                                 decision_files={p.name:sha(p) for p in (common_file,native_file)})
    return summary


def run():
    summary=calculate()
    (OUT/"selection-diagnostics.json").write_text(json.dumps(summary,indent=2,sort_keys=True)+"\n")
    for year,r in summary.items():
        print(year,r["all_offers_settled"],r["policies"]["native-rank"])


if __name__=="__main__":
    run()
