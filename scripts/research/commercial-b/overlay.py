"""Synchronized counterfactual for the three previously locked, singly executable sleeves."""
import argparse
from collections import Counter
from dataclasses import replace
from pathlib import Path

from acquire import HERE, checksum, read_json
import inventory
from run import write_gz
import spot_flow
from subscriber import evaluate, result_stats

def summarize(ledger):
    def stats(group):
        vals=[]
        for e in group:
            arm=e["arrivals"][15]
            if "gross_r" in arm:
                vals.append(arm["gross_r"]-arm["funding_r"]-.0015*arm["side_notional_r"])
        return result_stats(vals)
    return dict(net=stats(ledger),regimes={name:stats([e for e in ledger if e["regime"]==name])
                                          for name in sorted({e["regime"] for e in ledger})})


def main(store):
    spot=read_json(HERE/"spot-flow-transfer-lock.json")["configs"]
    oi=read_json(HERE/"inventory-transfer-lock.json")["configs"]
    scopes={"paired_source":spot,"position_inventory":oi}
    result={"selection_used":False,"locks":{name:checksum(HERE/name) for name in
                                           ("spot-flow-transfer-lock.json","inventory-transfer-lock.json")},"folds":{}}
    for fold in ("selection","transfer"):
        p,s=spot_flow.prepare(store,fold)
        _,v=inventory.prepare(store,fold)
        streams={**s,**v}
        out={}
        sets={}
        allrows={}
        for name,configs in scopes.items():
            r,rows=evaluate(p,streams,configs,fold,ledger=True,interval=spot_flow.FOLDS[fold])
            sets[name]={e["signal_id"] for e in rows}
            allrows.update({e["signal_id"]:e for e in rows})
            out[name]=dict(admissions=r["publishable"],stressed=summarize(rows)["net"])
        low,high,close=(p.hours[x] for x in ("low","high","close"))
        loc=(close-low)/(high-low)
        def ranked(e):
            where=float(loc.at[e.at,e.symbol])
            return replace(e,priority=where if e.side==1 else 1-where)
        normalized={k:(watch,[ranked(e) for e in offers]) for k,(watch,offers) in streams.items()
                    if k[0] in {c["family"] for c in [*spot,*oi]}}
        r,rows=evaluate(p,normalized,[*spot,*oi],fold,ledger=True,interval=spot_flow.FOLDS[fold])
        ids={e["signal_id"] for e in rows}
        union=set.union(*sets.values())
        # Distinct mechanisms can produce the same actionable symbol, side and confirmation clock.
        rawkeys={k:{(e["confirmed_at"],e["symbol"],e["side"]) for e in allrows.values() if e["signal_id"] in values}
                 for k,values in sets.items()}
        out.update(result=r,ledger=rows,regimes=summarize(rows)["regimes"],
                   standalone_key_overlap=len(set.intersection(*rawkeys.values())),
                   retained_by_source={k:len(values&ids) for k,values in sets.items()},
                   displaced=summarize([e for identity,e in allrows.items() if identity not in ids]),
                   added=summarize([e for e in rows if e["signal_id"] not in union]),
                   added_count=len(ids-union),displaced_count=len(union-ids),
                   dates_by_admissions=dict(Counter(r["daily"].values())))
        result["folds"][fold]=out
        print(fold,{k:r[k] for k in ("modeled_per_nairobi_day","completed","win_rate","profit_factor","expectancy_r")},flush=True)
    write_gz(HERE/"overlay.json.gz",result)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store",type=Path,required=True)
    main(parser.parse_args().store)
