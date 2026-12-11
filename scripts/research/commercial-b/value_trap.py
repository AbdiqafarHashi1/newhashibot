"""A frozen opposite-direction control after a failed prediction on June 2–15."""
import argparse
from dataclasses import replace
from pathlib import Path

import pandas as pd

from acquire import HERE, checksum
from intraday_feasibility import events, score
from panel import HOUR, load_panel, stamp
from profit_first import book
from run import write_gz

DATES={"screen":("2025-07-01","2025-07-15"),"later":("2025-09-01","2025-11-01")}


def run(store,stage):
    if stage=="later" and not book("value-trap-screen.json.gz")["advance"]:
        raise ValueError("The opposite-direction rule did not earn the later screen")
    first,last=DATES[stage]
    start,end=stamp(first)-3*HOUR,stamp(last)-3*HOUR
    dates=pd.date_range(first,last,freq="D",inclusive="left").strftime("%Y-%m-%d").tolist()
    tape=load_panel(store,(pd.Timestamp(last)+pd.offsets.MonthBegin()).date().isoformat())
    original=events(tape,("value_rotation",),start,end)["value_rotation"]
    mirror=[]
    for offer,target in original:
        original_stop=offer.entry-offer.side*offer.atr
        mirror.append((replace(offer,side=-offer.side,atr=abs(target-offer.entry),family="value_trap"),original_stop))
    rules={name:score(tape,offers,dates,end) for name,offers in (("value_trap",mirror),("value_rotation",original))}
    arm=rules["value_trap"]["arms"]["15m/15bps"]
    advance=(arm["profit_factor"] or 0)>=1.5 and arm["expectancy_r"]>0 and arm["closed_per_day"]>=.5
    sources={name:checksum(HERE/name) for name in ("intraday-pilot.json.gz","inputs.json","VALUE-TRAP.md")}
    for name in ("value_trap.py","intraday_feasibility.py"):
        sources[name]=checksum(Path(__file__).with_name(name))
    write_gz(HERE/f"value-trap-{stage}.json.gz",dict(rules=rules,days=dates,sources=sources,
             advance=advance,transport_delivered=None))
    for name,row in rules.items():
        a=row["arms"]["15m/15bps"]
        print(name,len(row["entries"]),{k:a[k] for k in ("completed","wins","net_r","profit_factor","expectancy_r","closed_per_day","median_hours","longest_loss_streak")})


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage",choices=DATES)
    p.add_argument("--store",type=Path,required=True)
    args=p.parse_args()
    run(args.store.resolve(),args.stage)
