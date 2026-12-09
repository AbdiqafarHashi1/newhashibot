"""Project cycle notifications and restart evidence into a local, deterministic research receipt."""
import pandas as pd
from reference import EVIDENCE, HOUR, atomic_json, read_json
from transfer import NAME


def project(account,events,entries,calendar_lock=True):
    receipts={}
    for e in events:
        cycle=f'{account}/{e["anchor"]}/{e["target_at"]}'
        transitions=[("TARGET_REACHED",e["target_at"]),("FLAT_AND_SECURED",e["secured_at"])]
        restart=None;first=None
        if "eligible_at" in e:
            transitions.extend([("ELIGIBLE",e["eligible_at"]),("MODELED_REQUEST",e["request_at"])])
        if "debit_at" in e:
            t=e["debit_at"]
            dt=pd.Timestamp(t,unit="s",tz="UTC")
            restart=int((dt.normalize()+pd.offsets.MonthBegin(1)).timestamp()) if calendar_lock else t
            first=next((r["at"] for r in entries if r["at"]>=restart),None)
            transitions.append(("MODELED_DEBIT_RECONCILED",t))
            if first is not None:
                transitions.append(("OBSERVED_RESTART",first))
        alerts=[dict(key=f"{cycle}/{name}/{audience}",audience=audience,state=name,at=t)
                for name,t in transitions for audience in ("admin","customer")]
        value=dict(event=e,modeled_restart_permitted_at=restart,first_observed_restart_entry=first,
                   states=transitions,modeled_notifications=alerts)
        if cycle in receipts and receipts[cycle]!=value:
            raise ValueError("Conflicting cycle evidence")
        receipts[cycle]=value
    return receipts


if __name__=="__main__":
    src=read_json(EVIDENCE/("evaluation/"+NAME+"-replace-C6--base.json.gz"))["postpass"]["cushion-100"]["continuous"]
    records=project("historical-F7",src["events"],src["entries"])
    atomic_json(EVIDENCE/"modeled-cycle-transitions.json",dict(cycles=records,external_messages=0,actual_cash=0))
    print(len(records),"modeled cycles")

