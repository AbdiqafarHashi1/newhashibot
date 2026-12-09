"""Pin the inputs to each non-screen portfolio and execution replay, including civil-time rules."""
import gzip
import json
import platform
from pathlib import Path
import subprocess
from zoneinfo import TZPATH
import numpy as np
import pandas as pd

from quotes import HERE, OUT, atomic_json, checksum
from study import code_pins, fingerprint


def main():
    code=code_pins()
    files=("portfolio.py","score.py","ticks.py","july.py","july_inputs.py","histdata.py","histdata_audit.py",
           "yen-band.mjs","yen_alternate.py","qualification.py","identities.py")
    code.update({str((HERE/f).relative_to(Path.cwd())):checksum(HERE/f) for f in files})
    clocks={key:checksum(next(Path(root)/key for root in TZPATH if (Path(root)/key).is_file()))
            for key in ("Europe/London","America/New_York","Africa/Nairobi")}
    environment=dict(python=platform.python_version(),pandas=pd.__version__,numpy=np.__version__,
                     node=subprocess.check_output(["node","-v"],text=True).strip(),zones=clocks)
    meta=json.loads((OUT/"data-manifest.json").read_text())
    july=json.loads((OUT/"july-inputs.json").read_text())
    phases=dict(meta["periods"],july=[["2026-07"],*july["score_utc"]])
    runs={}
    for phase,(months,start,end) in phases.items():
        archives=[dict(symbol=r["symbol"],month=r["month"],raw=r["archive_sha256"],normalized=r["rows_sha256"])
            for r in meta["inputs"]+july["exness"] if r["month"] in months]
        stages={"reference":f"events-{phase}.json.gz","portfolio":f"score-{phase}.json.gz"}
        if phase in ("review","transfer","july"):
            stages["ordered"]=f"ticks-{phase}.json.gz"
        pins=dict(scoring=[start,end],acquired_months=months,data=archives,frozen=checksum(OUT/"frozen.json"),
                  policy=checksum(OUT/"freeze-record.json"),runtime=environment,code=fingerprint(code))
        phases_for_run={k:dict(sha256=checksum(OUT/f),file=f) for k,f in stages.items()}
        if phase=="transfer":
            pins["subscriber_wait_declaration"]=checksum(OUT/"GENERATION-4.md")
        if phase=="july":
            secondary=json.loads((OUT/"histdata-gold-july.json").read_text())["results"][0]
            pins["second_publisher_archive"]=secondary["archive_sha256"]
            with gzip.open(OUT/"july-publisher.json.gz") as z:
                pins["publisher_trial"]=json.load(z)["trial"]
            phases_for_run["publisher"]=dict(file="july-publisher.json.gz",sha256=checksum(OUT/"july-publisher.json.gz"))
        runs[phase]=dict(identity=fingerprint(pins),inputs=pins,outputs=phases_for_run)
    atomic_json(OUT/"execution-identities.json",dict(code=code,runtimes=environment,runs=runs))


if __name__=="__main__":
    main()

