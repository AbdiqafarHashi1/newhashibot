"""One prior-range target on the two private hourly entries; reprice fills and recompute occupancy."""
import argparse
from collections import Counter
from pathlib import Path
import numpy as np

from acquire import checksum
from panel import HOUR, load_panel
from profit_first import bootstrap, offers, prepared
from profit_proposals import BLOCKS
from run import write_gz
from signal_mode_flow_check import FAMILIES
from signal_mode_inputs import FOLDS, REPORT, manifest
from signal_mode_study import PRIMARY, admit_rows, score
from strategies import Offer
from subscriber import Geometry, trade


def compare(store):
    pools = {}
    for fold in FOLDS:
        group = "winter" if fold == "winter" else "calibration"
        days, groups, counts = pools.setdefault(group, ([], {}, Counter()))
        old = offers(fold)
        source = manifest(fold)
        tape = load_panel(store, BLOCKS[fold][1], source)
        prices = {side:tape.hours[k].shift(1).rolling(24).agg(how)
                  for side, k, how in [(1, "high", "max"), (-1, "low", "min")]}
        rows = [r for r in old["rows"] if r["family"] in FAMILIES]
        upper = old["last"]
        changed = []
        for r in rows:
            t, sym, side, entry = r["at"], r["symbol"], r["side"], r["price"]
            observed = prices[side].at[t, sym]
            if not np.isfinite(observed):
                counts["missing_range"] += 1
                continue
            risk = abs(entry-r["stop"])
            target = side * min(side*r["target"], side*observed)
            rr = side * (target-entry) / risk
            if rr < .5:
                counts["insufficient_room"] += 1
                continue
            counts["valid"] += 1
            offer = Offer(t,sym,side,entry,risk,0,r["family"],"",r["watch_at"])
            plan = Geometry(entry,r["stop"],target,risk)
            cfg = dict(width=1,target=rr,hours=24)
            arrivals = {str(lag):trade(tape,offer,cfg,lag,upper,plan=plan) for lag in (0,5,15)}
            changed.append({**r,"target":target,"arrivals":arrivals})
        days.extend(prepared({**old,"rows":rows+changed}))
        for tag, proposals in (("original",rows),("range",changed)):
            subsets = {f:dict(families=[f],route=False) for f in FAMILIES}
            subsets["pair"] = dict(families=FAMILIES,route=False)
            for k, selected in admit_rows(proposals,subsets).items():
                groups.setdefault(tag+"/"+k,[]).extend(selected)
    results = {}
    for label,(days,groups,counts) in pools.items():
        comparisons = {k:score(rows,days) for k,rows in groups.items()}
        before, after = (comparisons[k+"/pair"][PRIMARY]["daily_exit_r"] for k in ("original","range"))
        delta = [after[d]-before[d] for d in days]
        for group in comparisons.values():
            for a in group.values():
                a.pop("daily_admissions")
                a.pop("daily_exit_r")
        results[label] = dict(books=comparisons,candidates=dict(counts),difference_r_per_day=sum(delta)/len(delta),
                              paired_seven_day_95=bootstrap(delta))
    return dict(protocol_sha256=checksum(REPORT/"TARGETS.md"),selection_sha256=checksum(REPORT/"selection.json"),
                results=results)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", type=Path, required=True)
    args = parser.parse_args()
    receipt = compare(args.store)
    write_gz(REPORT/"target-comparison.json.gz",receipt)
    for label, r in receipt["results"].items():
        print(label,r["difference_r_per_day"],r["books"]["range/pair"][PRIMARY]["profit_factor"])
