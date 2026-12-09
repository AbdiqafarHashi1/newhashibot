"""Restore the already used prior-2024 tape from its own pinned V2 receipt."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os
from reference import EVIDENCE, REFERENCE, STORE, atomic_json, claim_usage, read_json
from data import materialize, month_bounds

PAST=STORE/"prior-2024"
A="2023-10-01T00:00:00Z"
B="2024-10-01T00:00:00Z"


def prepare():
    claim_usage(STORE,"crypto",A,B,"development","mission-A-previously-used-prior-2024")
    folder=REFERENCE/"docs/research/crypto-prop-v2-final-20261209"
    market=read_json(folder/"prior-2024.json.gz")["inputs"]
    def one(r):
        if "/daily/" in r["source"]:
            from datetime import datetime,timedelta,timezone
            lo=datetime.fromisoformat(r["supplement_date"]).replace(tzinfo=timezone.utc)
            a,b=lo.isoformat(),(lo+timedelta(days=1)).isoformat()
        else:
            a,b=month_bounds(r["month"])
        from data import millis
        if not (millis(A)<=millis(a)<millis(b)<=millis(B)):
            raise ValueError("Prior-window input outside declaration")
        shape=dict(venue="Binance",start=a,end_exclusive=b,sha256=r["sha256"],path=None,hash_unit="archive",urls=[r["source"]])
        path=materialize(shape,STORE,fetch=True)
        target=PAST/r["kind"]/r["source"].split("/")[-1]
        target.parent.mkdir(parents=True,exist_ok=True)
        if not target.exists():
            os.link(path,target)
        target.with_suffix(".sha256").write_text(r["sha256"]+"\n")
        return dict(instrument=r["symbol"],data_type=r["kind"],start=a,end_exclusive=b,sha256=r["sha256"],url=r["source"])
    with ThreadPoolExecutor(8) as pool:
        rows=list(pool.map(one,market))
    atomic_json(EVIDENCE/"prior-2024-manifest.json",dict(owner="A",market="Binance USD-M fixed ten",
        status="previously used by PR 285; cross-environment use not exclusive",purpose="earlier calendar transfer of frozen sleeve and Funded policies",
        start=A,warmup_end="2024-01-01",end_exclusive=B,horizon_hours=72,objects=rows))
    print("Prior window",len(rows),"verified objects")


if __name__=="__main__":
    prepare()

