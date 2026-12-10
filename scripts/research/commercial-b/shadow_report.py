"""Read private receiver receipts on a specified Nairobi calendar. This command is offline."""
import argparse
from collections import Counter
from datetime import date, datetime, time, timedelta
import json
from math import ceil
from pathlib import Path
import sqlite3
from zoneinfo import ZoneInfo

NAIROBI=ZoneInfo("Africa/Nairobi")
QUARTER=900_000


def report(db,scope,first,end):
    if end<=first:
        raise ValueError("End must follow start and is exclusive")
    boundary=lambda d: int(datetime.combine(d,time.min,NAIROBI).timestamp()*1000)
    left,right=boundary(first),boundary(end)
    daily={(first+timedelta(days=i)).isoformat():0 for i in range((end-first).days)}
    db.row_factory=sqlite3.Row
    if not db.execute("select 1 from progress where scope=?",(scope,)).fetchone():
        raise ValueError("Unknown private receiver scope")
    has_batches=bool(db.execute("select 1 from sqlite_master where type='table' and name='shadow_batches'").fetchone())
    known_quarters=set()
    raw=set()
    references={}
    if has_batches:
        for b in db.execute("select * from shadow_batches where scope=? and decision_at>=? and decision_at<? order by version",
                            (scope,left,right)):
            known_quarters.add(b["decision_at"])
            for e in json.loads(b["events"]):
                if e["signal_status"]=="CONFIRMED" and e["symbol"].endswith("USDT"):
                    raw.add(e["parent_conditional_id"])
            for r in json.loads(b["reference_results"]):
                if left<=r["closedAt"]<right:
                    references[r["setupId"]]=r["outcome"]
    receipts=list(db.execute("select * from receipts where scope=? and at>=? and at<? order by at,key",(scope,left,right)))
    status=Counter()
    delivered=set()
    local_latency=[]
    provider_latency=[]
    for r in receipts:
        if not r["key"].endswith(":CONFIRMED"):
            continue
        id=r["key"].removesuffix(":CONFIRMED")
        state=r["state"]
        if state=="delivered" and not (r["message_id"] and r["acknowledged_at"] is not None and r["provider_time"] is not None):
            state="receipt_incomplete"
        elif state=="delivered" and r["acknowledged_at"]>=right:
            state="ack_after_interval"
        status[state]+=1
        if state=="delivered":
            delivered.add(id)
            d=datetime.fromtimestamp(r["at"]/1000,NAIROBI).date().isoformat()
            daily[d]+=1
            for timestamps,instant in ((local_latency,r["acknowledged_at"]),(provider_latency,r["provider_time"])):
                if instant>=r["at"]:
                    timestamps.append((instant-r["at"])/1000)
    def quantiles(values):
        values=sorted(values)
        return {p:values[ceil(len(values)*q)-1] if values else None for p,q in (("p50",.5),("p95",.95))}
    result_ids={r["key"].removesuffix(":PRIMARY_RESULT") for r in receipts if r["key"].endswith(":PRIMARY_RESULT")
                and r["state"]=="delivered" and r["message_id"] and r["acknowledged_at"] is not None and r["acknowledged_at"]<right}
    return dict(nairobi_start=first.isoformat(),nairobi_end_exclusive=end.isoformat(),calendar_days=len(daily),
                observed_quarter_hours=len(known_quarters),unverified_quarter_hours=(right-left)//QUARTER-len(known_quarters),
                unique_confirmations_in_captured_journal=len(raw) if has_batches else None,
                receipt_states=dict(status),acknowledged_confirmations=len(delivered),daily_acknowledged_by_signal_date=daily,
                acknowledged_per_calendar_day=len(delivered)/len(daily),
                decision_to_provider_seconds=quantiles(provider_latency),decision_to_local_ack_seconds=quantiles(local_latency),
                delivered_reference_levels=dict(Counter(references[i] for i in delivered & result_ids & references.keys())),
                subscriber_net_win_rate=None,subscriber_profit_factor=None,subscriber_fills=None)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--receipts",type=Path,required=True)
    parser.add_argument("--scope",required=True,help="The receiver scope for one bot and private operator")
    parser.add_argument("--start",type=date.fromisoformat,required=True,help="First Nairobi date")
    parser.add_argument("--end",type=date.fromisoformat,required=True,help="Exclusive Nairobi date")
    args=parser.parse_args()
    conn=sqlite3.connect(args.receipts.resolve().as_uri()+"?mode=ro",uri=True)
    try:
        print(json.dumps(report(conn,args.scope,args.start,args.end),indent=2))
    finally:
        conn.close()
