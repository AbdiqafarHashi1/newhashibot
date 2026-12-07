"""Run fixed, offline Gold one-hour exit comparison with existing native replay."""
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
# The research folder has an inspect.py; use the standard library module.
sys.path=[p for p in sys.path if Path(p).resolve()!=HERE]
import pandas as pd
sys.path.append(str(HERE))
from prepare_native_gold import aggregate
sys.path.append(str(HERE))
from native_gold_edge import NativeData, s, ROOT

ARCHIVES={
    "2026-09":"3d874f6fa28dadcd8954bd385452200258f638a66b8cc30976baadeb85e98491",
    "2026-10":"a131b2c531a58c5e4470f9b65afea4d7894816d7c7bfd580dba70dbe877dc981",
}
STRATEGIES={"gold.native-momentum-15-48-2-5","gold.native-band-reentry-15-48-3-5"}

def main(input_dir, loader, output):
    if not Path(loader).is_file():raise ValueError("tsx loader required")
    data_path=ROOT/".tmp/gold-micro/data"
    target=ROOT/".tmp/gold-simple"
    data_path.mkdir(parents=True,exist_ok=True)
    target.mkdir(parents=True,exist_ok=True)
    sys.path.insert(0,str(ROOT/"scripts/research/gold-micro"))
    from acquire import acquire
    os.chdir(ROOT)
    results=[]
    for month, digest in ARCHIVES.items():
        src=Path(input_dir).resolve()/f"XAUUSD-{month}.zip"
        if hashlib.sha256(src.read_bytes()).hexdigest()!=digest:raise ValueError("exact archive required")
        local=data_path/src.name
        if not local.exists():local.symlink_to(src)
        if hashlib.sha256(local.read_bytes()).hexdigest()!=digest:raise ValueError("cached archive mismatch")
        manifest=acquire(month)
        if manifest["archiveSha256"]!=digest:raise ValueError("cached aggregation archive mismatch")
        raw=(data_path/f"XAUUSD-1m-{month}.json").read_bytes()
        if hashlib.sha256(raw).hexdigest()!=manifest["rowsSha256"]:raise ValueError("cached M1 changed")
        frame=pd.DataFrame(json.loads(raw));frame.index=pd.to_datetime(frame.open_time,utc=True)
        (target/"native-bars.json").write_text(json.dumps({str(w):aggregate(frame,w)[0] for w in (15,60)},separators=(",",":")))
        subprocess.run(["node","--import",loader,"scripts/research/gold-turbo/native_gold_signals.ts"],check=True)
        data=NativeData([month])
        data.native=json.loads((target/"native-signals.json").read_text())
        candidates=[];arms=[]
        for row in data.native:
            sid=row["strategy_id"]
            if sid not in STRATEGIES:continue
            c=row["configuration"]
            for style in (0,5):
                i=len(candidates);candidates.append(dict(family=sid,n=c["n"],stop=c["stop"],rr=c["rr"],hold=c.get("hold",c["n"]*4)*c["minutes"],style=style,session=1,mode=0))
                for stress in (False,True):
                    arms.append(dict(candidate=i,strategy_id=sid,style=style,risk=1,leverage=100,commission=3.5,slip=.05 if stress else .02,delayMs=500 if stress else 200,manageMs=500 if stress else 200,sampleMs=200,capital=25000,stress=stress))
        if len(candidates)!=4:raise ValueError("frozen lineup incomplete")
        s.tick_replay.library=lambda:s.library("native_gold_ticks.cpp")
        s.tick_replay.Replay=s.MarginReplay
        result=s.tick_replay.run_month(data,month,candidates,arms)
        result["inputs"]=manifest
        result["sourceCandidates"]={row["strategy_id"]:len(row["candidates"]) for row in data.native}
        for row in result["results"]:
            trades=row["trades"]
            assert abs(row["endingBalance"]-25000-sum(t[6] for t in trades))<1e-6
            row["after100BeforeFinancing"]=row["endingBalance"]-25100
            row["activeDays"]=len({int(t[0]//86400000) for t in trades})
            print(month,row["arm"]["strategy_id"],row["arm"]["style"],row["arm"]["stress"],row["closedTrades"],row["returnPct"],row["drawdownPct"],flush=True)
        results.append(result)
    Path(output).write_text(json.dumps(results,separators=(",",":"),allow_nan=False)+"\n")

if __name__=="__main__":main(*sys.argv[1:])
