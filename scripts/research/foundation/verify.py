"""Verify decisive receipts at the selected release and the pinned PR 285 research revision."""
from collections import Counter
import csv
import gzip
import hashlib
import io
import json
from statistics import mean, median
import subprocess

from data import ROOT, RESEARCH, checksum, read_json, records

BASE = "169c6373fa79ad3ab2a30faf0d34be8777fe3175"
V2 = "27882fb1b8929f4023f6f4feaf0505b2bef53c18"
FINAL = "docs/research/crypto-prop-v2-final-20261209"
LIFECYCLE = "docs/research/crypto-prop-v2-lifecycle-20261209"


def blob(rev, path):
    return subprocess.check_output(["git", "show", rev + ":" + str(path)], cwd=ROOT)


def v2_sums():
    verified = {}
    for folder in (LIFECYCLE, FINAL):
        for line in blob(V2, folder + "/SHA256SUMS").decode().splitlines():
            digest, name = line.split()
            path = folder + "/" + name
            if hashlib.sha256(blob(V2, path)).hexdigest() != digest:
                raise ValueError(f"PR 285 checksum mismatch: {path}")
            verified[path] = digest
    return verified


def curve(days):
    return {limit: sum(d <= limit for d in days) for limit in (7, 14, 21, 30, 60, 90)}


def account(arm):
    paths = arm["evaluation"]
    days = [(p["phases"][1]["passed_at"] - p["start"]) / 86400 for p in paths if len(p["phases"]) == 2]
    c = arm["continuous"]
    debits = c["payouts"]
    gaps = [(b["at"] - a["at"]) / 86400 for a, b in zip(debits, debits[1:])]
    return dict(eligible_starts=len(paths), full=len(days), completion_by_day=curve(days),
                strict_under_30=sum(d < 30 for d in days), median_passing_days=median(days) if days else None,
                first_paid=sum(bool(p["payouts"]) for p in paths), repeat_paid=sum(len(p["payouts"]) >= 2 for p in paths),
                continuous_months=len(c["months"]), paying_months=len({p["month"] for p in debits}),
                continuous_cash80=sum(p["cash80"] for p in debits), mean_payout_gap_days=mean(gaps) if gaps else None,
                continuous_drawdown=c["drawdown"], continuous_failure=c["failure"],
                all_firm_breaches=arm["summary"]["firm_breaches_all"])


def audit():
    pins = v2_sums()
    pinned = json.loads(gzip.decompress(blob(V2, FINAL + "/pinned.json.gz")))
    ceiling_path = RESEARCH / "crypto-prop-ceiling-sweep-20261208/receipt.json.gz"
    ceiling = read_json(ceiling_path)
    if checksum(ceiling_path) != pinned["ceiling_sha256"] or ceiling["promoted"] != 47:
        raise ValueError("Selected reference changed")
    grid = next(row for row in ceiling["ranked"] if row["id"] == 47)
    arms = pinned["results"]
    fallback = "V1-plus-F-protected-rolling"
    cap = 25000 * (1 - .085)
    summary = list(csv.DictReader(io.StringIO(blob(V2, FINAL + "/comparison.csv").decode())))
    arm_metrics = {k: account(v) for k, v in arms.items() if "/" not in k}
    for row in summary:
        if row["window"] != "pinned" or row["arm"] not in arm_metrics:
            continue
        m = arm_metrics[row["arm"]]
        if (int(row["passes"]) != m["full"] or int(row["sub30"]) != m["strict_under_30"] or
                abs(float(row["continuous_cash80"]) - m["continuous_cash80"]) > .00001):
            raise ValueError("CSV and account receipts disagree")
    if grid["overall"]["full"] != arm_metrics[fallback]["full"] or grid["overall"]["under30"] != arm_metrics[fallback]["strict_under_30"]:
        raise ValueError("Frozen V1 evaluation differs between receipts")

    old_phases = {r["start"]: (r["phase1_at"], r["full_at"]) for r in grid["cases"]}
    new_phases = {}
    for path in arms[fallback]["evaluation"]:
        passing = [stage["passed_at"] for stage in path["phases"]]
        new_phases[path["start"]] = tuple((passing + [None, None])[:2])
    if len(old_phases) != 20 or len(new_phases) != len(arms[fallback]["evaluation"]) or old_phases != new_phases:
        raise ValueError("V1 phase completion timestamps differ between research revisions")

    controls = {
        "personal": "personal-crypto-30pct-20261207/receipt.json",
        "personal_transfer": "personal-crypto-doubling-20261207/receipt.json",
        "vip_admission": "crypto-vip-canonical-smoke/full.json",
        "vip_delays": "crypto-vip-native-5m/comparison.json",
        "vip_four_source": "nov-four-source/receipt.txt",
        "vip_source_geometry": "mission1-commercial-e-20261203/vip-paper-source-replay.json",
        "arbitration": "vip-arbitration-20261205/crypto-optimization.json",
        "fx": "mission1-forex-20261203/summary.json",
        "fx_gaps": "mission1-forex-20261203/rollover-diagnostic.json",
        "gold": "edge-evidence-20261127/native-gold-summary.json",
        "ledger": "edge-evidence-20261127/scorecard.json",
    }
    receipts = {}
    for label, path in controls.items():
        digest = checksum(RESEARCH / path)
        if digest != hashlib.sha256(blob(BASE, "docs/research/" + path)).hexdigest():
            raise ValueError(f"Release receipt differs: {path}")
        receipts[label] = dict(path="docs/research/" + path, sha256=digest)
    def source(label):
        return read_json(ROOT / receipts[label]["path"])
    personal = source("personal")["scopes"]["HISTORY"]["cases"]
    transfer = source("personal_transfer")["scopes"]
    vip = source("vip_admission")["arms"]["ten"]
    fx = source("fx")
    native = source("gold")["result"]["results"]
    src = source("vip_source_geometry")
    rows = list(records())
    return dict(base=BASE, pr285=V2, v2_checksums=pins, receipt_checksums=receipts,
                ceiling=dict(sha256=checksum(ceiling_path), cells=len(ceiling["ranked"]), selected=grid["id"],
                             matched_phase_paths=len(old_phases), input_count=ceiling["input_count"], all_start_failures=Counter(c["failure"] or "none" for c in grid["cases"])),
                prop=arm_metrics,
                protected_stress_cushions_usd={k.split("/")[1]: v["continuous"]["min_equity"] - cap
                                               for k, v in arms.items() if k.startswith(fallback + "/")},
                personal_day90_pct={k: personal[k]["ninety_day_return_pct"] for k in ["2:0:10","3:0:10","4:0:10","5:0:10"]},
                personal_transfer_day90_pct={k: scope["cases"]["PULLBACK_2:10"]["day_90_pct"] for k, scope in transfer.items()},
                vip_ten={k: vip[k] for k in ("raw","proposed","admitted","activated","states","rejected")},
                vip_ten_15min=next(r for r in source("vip_delays")["ten"]["arms"] if r["delay"] == 15 and r["cost"] == 15),
                vip_original_targets={k: src[k] for k in ("proposals","completed","positive","net_r")},
                fx_continuous_5000={k: {a: runs[1]["metrics"][a] for a in ("closedTrades","winRate","profitFactor","netReturnPct")}
                                   for k, runs in fx.items() if "continuous" in k and runs[1]["capital"] == 5000},
                gold_tick_runs=[{k: run[k] for k in ("arm","returnPct","closedTrades","drawdownPct")} for run in native
                                if run["arm"].get("profile") == "QUALIFICATION_025" and run["arm"].get("capital") == 25000],
                source_objects=len(rows), embargoed_objects=sum(r["usage"].startswith("embargo") for r in rows))


if __name__ == "__main__":
    print(json.dumps(audit(), indent=2, sort_keys=True))
