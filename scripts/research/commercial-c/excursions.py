"""Retain the five-minute subscriber's geometry and path evidence behind every discovery trial."""
import gzip
import json
from market import Panel, TARGETS
from paper import Replay
from pick import discovery
from quotes import OUT
from study import compressed, get_entries, simulate

FIELDS = ("state","entry","first_quote_ms","exit_at","net_r","deviation_r","effective_rr","holding_min",
          "mfe_r_bound","mae_r_bound","to_mfe_min","giveback_r_bound","original_stop_min","spread",
          "commission_quote","financing_quote","simultaneous_levels")


def main():
    replay=Replay(Panel("discovery"))
    tape={}
    for t in discovery():
        c=t["candidate"]
        rows=[]
        entries,_=get_entries(replay,c)
        for e, expected in zip(entries,t["result"]["tape"],strict=True):
            o=simulate(replay,e,c,5,False,True)
            if o["state"]!=expected[3] or abs((o.get("net_r") or 0)-(expected[4] or 0))>1e-10:
                raise ValueError(f"Discovery outcome differs: {t['trial']} {e['at']}")
            rows.append([e["symbol"],e["watch"],e["at"],e["side"],e["entry"],e["risk"],
                         e["session"], e["regime"],*[o.get(k) for k in FIELDS],
                         [o.get("target_minutes_before_original_stop",{}).get(str(x)) for x in TARGETS]])
        tape[t["trial"]]=rows
    compressed(OUT/"discovery-excursions.json.gz",dict(
        columns=["symbol","watch_utc_min","confirmation_utc_min","side","reference","initial_risk","session","regime",*FIELDS,"touch_minute_ladder"],
        ladder=TARGETS,scope="Observed executable-side extrema up to modeled exit, unknown ordering inside the exit minute. Ladder uses conservative ordered target-before-original-stop up to the intended horizon. Null means unavailable or not reached.",trades=tape))
    print("Matched every saved 5-minute discovery outcome across",len(tape),"trials")


if __name__=="__main__":
    main()

