"""Run with the original September and October ZIPs, in that order."""
import argparse
import csv
import hashlib
import io
import json
import math
import zipfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import mean

HASHES = ["3d874f6fa28dadcd8954bd385452200258f638a66b8cc30976baadeb85e98491",
          "a131b2c531a58c5e4470f9b65afea4d7894816d7c7bfd580dba70dbe877dc981"]
PAIRS = {"09": [(4,18,"employment"), (11,25,"CPI"), (10,17,"PPI")],
         "10": [(2,9,"employment"), (14,7,"CPI"), (15,8,"PPI")]}
COST = {"base": (200,.055), "stress": (500,.10)}


def read_quotes(path, month, digest):
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != digest:
            raise ValueError("Source hash mismatch")
    dates = {f"2026-{month}-{d:02}" for a,b,_ in PAIRS[month] for d in (a,b)}
    slots = defaultdict(dict)
    with zipfile.ZipFile(path) as archive:
        member, = archive.namelist()
        with archive.open(member) as f:
            for row in csv.DictReader(io.TextIOWrapper(f, encoding="ascii")):
                stamp = row["Timestamp"]
                if stamp[:10] not in dates or stamp[11:16] not in {
                    "12:29","12:34","12:35","12:40","12:50","13:05"}:
                    continue
                dt = datetime.fromisoformat(stamp.replace("Z","+00:00"))
                if dt.utcoffset() != timezone.utc.utcoffset(dt) or row["Symbol"] != "XAUUSD_Raw_Spread":
                    raise ValueError("Unexpected source quarter-hour or symbol")
                bid, ask = float(row["Bid"]), float(row["Ask"])
                if not (0 < bid <= ask and math.isfinite(ask)):
                    continue
                ms = dt.second * 1000 + dt.microsecond / 1000
                day = slots[stamp[:10]]
                minute = stamp[11:16]
                quote = (dt.isoformat(timespec="microseconds"),bid,ask)
                if minute in ("12:29","12:34"):
                    if ms >= 58000:
                        day[minute] = max(day.get(minute,quote),quote,key=lambda q:q[0])
                else:
                    for case,(lag,_) in COST.items():
                        if lag <= ms <= lag+2000:
                            key = (minute,case)
                            day[key] = min(day.get(key,quote),quote,key=lambda q:q[0])
    return slots


def receipt(slots, case, delay):
    start = slots.get("12:29")
    end = slots.get("12:34")
    entry = slots.get(({0:"12:35",5:"12:40",15:"12:50"}[delay],case))
    exit_quote = slots.get(("13:05",case))
    result = dict(start=start, decision=end, entry=entry, exit=exit_quote)
    if None in (start,end,entry,exit_quote):
        return dict(result, skip="missing timely quote")
    change = sum(end[1:])-sum(start[1:])
    if change == 0:
        return dict(result, skip="flat predictor")
    gross = exit_quote[1]-entry[2] if change>0 else entry[1]-exit_quote[2]
    net = gross - 2*COST[case][1]
    return dict(result, direction=1 if change>0 else -1, usd_oz=net,
                bps=20000*net/sum(entry[1:]))


def run(paths):
    rows, summary = [], []
    for (month,pairs),path,digest in zip(PAIRS.items(),paths,HASHES,strict=True):
        quotes = read_quotes(path,month,digest)
        for case in COST:
            for delay in (0,5,15):
                paired = []
                for a,b,series in pairs:
                    row = dict(month=month,case=case,delay=delay,series=series)
                    for key,day in (("event",a),("control",b)):
                        date = f"2026-{month}-{day:02}"
                        row[key] = dict(date=date,**receipt(quotes.get(date,{}),case,delay))
                    rows.append(row)
                    if all("bps" in row[k] for k in ("event","control")):
                        paired.append(row)
                out = dict(month=month,case=case,delay=delay,scheduled=len(pairs),matched=len(paired))
                for metric in ("bps","usd_oz"):
                    for key in ("event","control"):
                        out[f"{key}_{metric}"] = mean(r[key][metric] for r in paired) if paired else None
                    out[f"excess_{metric}"] = mean(r["event"][metric]-r["control"][metric] for r in paired) if paired else None
                summary.append(out)
    return dict(summary=summary, receipts=rows, sha256=HASHES)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("archives", nargs=2, type=Path)
    print(json.dumps(run(parser.parse_args().archives),indent=2))
