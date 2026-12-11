"""Predeclared retest watches on ordered native bars after a structural hourly event."""
import numpy as np
import pandas as pd

import generation2
from panel import FIVE, HOUR
from strategies import mechanisms as hourly, Offer

PARENTS = ("peer_acceptance","prior_day_retest","funding_squeeze","auction_rejection")
def candidates():
    return [dict(family=f"{parent}_retest_{depth}",width=w,target=r,hours=24)
            for parent in PARENTS for depth in ("shallow","deep") for w in (2.5,4.) for r in (.5,1.,1.5)]


def mechanisms(tape):
    base = {**hourly(tape),**generation2.mechanisms(tape)}
    result = {}
    for parent in PARENTS:
        for depth, distance in (("shallow",.35),("deep",.8)):
            family = f"{parent}_retest_{depth}"
            for side in (1,-1):
                _, triggers = base[parent,side]
                clock = tape.hours["close"].index
                watches = pd.DataFrame(False,index=clock,columns=tape.symbols)
                offers = []
                for signal in triggers:
                    watches.at[signal.at,signal.symbol] = True
                    start = (signal.at-tape.start)//FIVE
                    level = signal.entry-side*distance*signal.atr
                    stop = signal.entry-side*1.75*signal.atr
                    front_run = signal.entry+side*1.5*signal.atr
                    path = tape.native[signal.symbol][start:start+12]
                    touched = False
                    for offset,(opened,high,low,close) in enumerate(path):
                        if not np.isfinite([opened,high,low,close]).all():
                            break
                        adverse,favorable = (low,high) if side==1 else (high,low)
                        if side*(adverse-stop)<=0 or side*(favorable-front_run)>=0:
                            break
                        touched |= side*(adverse-level)<=0
                        if not touched or side*(close-level)<=0 or side*(close-opened)<=0:
                            continue
                        at = signal.at+(offset+1)*FIVE
                        hour = at//HOUR*HOUR
                        if hour in clock and tape.observed.at[hour,signal.symbol]:
                            offers.append(Offer(at,signal.symbol,side,close,signal.atr,signal.priority,
                                                family,signal.regime,signal.at))
                        break
                result[family,side] = watches,offers
    return result
