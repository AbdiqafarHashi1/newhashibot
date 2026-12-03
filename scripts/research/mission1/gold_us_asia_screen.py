"""Research only: python scripts/research/mission1/gold_us_asia_screen.py SEPTEMBER.zip OCTOBER.zip.

Hypothesis source: https://doi.org/10.2139/ssrn.7257240
Use original Exness Raw Spread XAUUSD archives restored from project Library.
Source SHA-256s:
  September: 3d874f6fa28dadcd8954bd385452200258f638a66b8cc30976baadeb85e98491
  October:   a131b2c531a58c5e4470f9b65afea4d7894816d7c7bfd580dba70dbe877dc981
Tested result: 35 matched dates, 15 primary long cases (7 Sep / 8 Oct).
Mean stress USD/oz -7.3300667 (+4.4896571 unconditional long).
5m / 15m delayed primary stress -6.7378 / -6.7866667.
Reject continuation in this form. Do not promote the inverted or negative-US
diagnostic as a strategy based on a known two-month split.
Full receipts JSON SHA-256: 4ceef9c99dc42db2e4594943e5a2bd8e2ef75632430f5169d1c092606f984228
"""
import hashlib
import json
import sys
import zipfile
from datetime import date
from pathlib import Path
from statistics import mean

PROTOCOL = json.loads(r'''{
  "dates": "2026-09-01 to 2026-10-31, known development only",
  "days": "Tue-Fri UTC Asia start, previous day Mon-Thu; no weekend exposures",
  "predictor": "previous 14:30 UTC first quote at or within 60s through latest quote strictly before next midnight, within 60s; daily rollover is included in that marked return",
  "entry": "00:05 UTC; fixed lag 200ms base / 500ms stress; first quote at or within 60s after intended instant, with subscriber 0/5/15 minute sensitivity",
  "exit": "07:55 UTC under same latency and quote availability",
  "adverseCost": "observed bid and ask at open/close; extra $0.02/$0.05 slippage per side and $3.50/$5 per 100oz lot commission per side; costs expressed USD/oz",
  "controls": "same positive-US dates short as placebo, all eligible dates unconditional long and negative-US subset long",
  "decision": "positive-US → long diagnostic, 0-minute gate: at least 12 qualifying dates each month and positive stressed mean in each month, with overall stressed mean above unconditional; no stop, margin, leverage, exact broker spec, account or Prop claim. Failure stops scope expansion."
}''')
LAGS = {"base": 200, "stress": 500}
SLIPPAGE = {"base": 0.02, "stress": 0.05}
COMMISSION = {"base": 0.035, "stress": 0.05}

def pnl(direction, entry, exit_, cost):
    if direction == 1:
        gross = exit_[0] - entry[1]
    else:
        gross = entry[0] - exit_[1]
    return gross - 2 * (SLIPPAGE[cost] + COMMISSION[cost])

def scan(paths):
    rows = {}
    source_hashes = {}
    for p in paths:
        source_hashes[p.name] = hashlib.file_digest(p.open("rb"), "sha256").hexdigest()
        with zipfile.ZipFile(p) as z:
            assert len(z.namelist()) == 1
            with z.open(z.namelist()[0]) as file:
                assert file.readline().strip() == b'"Exness","Symbol","Timestamp","Bid","Ask"'
                for line in file:
                    if not line.startswith(b'"exness","XAUUSD_Raw_Spread","'):
                        raise ValueError("Archive does not contain the expected quotes")
                    stamp = line[30:54]
                    hhmm = stamp[11:16]
                    if hhmm not in (b"14:30", b"23:59", b"00:05", b"00:10", b"00:20", b"07:55"):
                        continue
                    b, a = map(float, line.rsplit(b",", 2)[-2:])
                    if not (0 < b <= a):
                        continue
                    q = (b, a, stamp.decode())
                    day = stamp[:10].decode()
                    slot = rows.setdefault(day, {})
                    if hhmm == b"14:30":
                        slot.setdefault("us_open", q)
                    elif hhmm == b"23:59":
                        slot["us_last"] = q
                    else:
                        sub_min_ms = int(stamp[17:19]) * 1000 + int(stamp[20:23])
                        for cost, lag in LAGS.items():
                            if sub_min_ms >= lag:
                                slot.setdefault((hhmm.decode(), cost), q)
    receipts = []
    rejected = []
    for d, slot in sorted(rows.items()):
        ad = date.fromisoformat(d)
        if not (date(2026,9,1) <= ad <= date(2026,10,31)) or ad.weekday() not in (1,2,3,4):
            continue
        us = rows.get(date.fromordinal(ad.toordinal()-1).isoformat(), {})
        times = (("00:05", 0), ("00:10", 5), ("00:20", 15))
        if not (set(us) >= {"us_open", "us_last"} and
                all((t, co) in slot and ("07:55", co) in slot for t, _ in times for co in LAGS)):
            rejected.append(d)
            continue
        delta = (sum(us["us_last"][:2]) - sum(us["us_open"][:2])) / 2
        if not delta:
            rejected.append(d)
            continue
        for t, dl in times:
            for co in LAGS:
                e, x = slot[(t,co)], slot[("07:55",co)]
                receipts.append({"date":d,"delay":dl,"cost":co,"us_delta":delta,
                    "entry_at":e[2],"exit_at":x[2],"entry_bid":e[0],"entry_ask":e[1],
                    "exit_bid":x[0],"exit_ask":x[1],"long":pnl(1,e,x,co),"short":pnl(-1,e,x,co)})
    def subset(day_prefix, delay, cost, sign, direction):
        ys = [r[direction] for r in receipts if r["date"].startswith(day_prefix)
              and r["delay"] == delay and r["cost"] == cost
              and (sign == 0 or sign*r["us_delta"] > 0)]
        return {"n":len(ys),"mean_usd_oz":mean(ys) if ys else None,
                "positive":sum(v>0 for v in ys)}
    summaries = []
    for month in ("", "2026-09", "2026-10"):
        for dl in (0,5,15):
            for co in LAGS:
                summaries.append({"month":month or "pooled","delay":dl,"cost":co,
                    "primary":subset(month,dl,co,1,"long"),
                    "unconditional":subset(month,dl,co,0,"long"),
                    "negative_us":subset(month,dl,co,-1,"long"),
                    "inverted":subset(month,dl,co,1,"short")})
    gate = [r for r in summaries if r["delay"] == 0 and r["cost"] == "stress"]
    passes = all(r["primary"]["n"]>=12 and r["primary"]["mean_usd_oz"]>0 for r in gate[1:])
    passes = passes and gate[0]["primary"]["mean_usd_oz"]>gate[0]["unconditional"]["mean_usd_oz"]
    return {"protocol":PROTOCOL,"input_sha256":source_hashes,"skipped_dates":rejected,
        "gate_passed":passes,"summaries":summaries,"receipts":receipts}

if __name__ == "__main__":
    assert abs(pnl(1,(100,101),(104,105),"base")-2.89)<1e-9
    assert abs(pnl(-1,(100,101),(104,105),"stress")+5.2)<1e-9
    print(json.dumps(scan([Path(x) for x in sys.argv[1:]]), indent=2, allow_nan=False))
