"""Verify the submitted Evaluation receipts, first passages, source identities and native drafts offline."""
from collections import Counter
from datetime import datetime, timezone
import gzip
import hashlib
import math

from purchase_coverage import DAY, OUT, ROOT, measure, read, sha, swing_cases


def require(condition, message):
    if not condition:
        raise ValueError(message)


def epoch(day):
    return int(datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp())


CUTOFF = {"train":epoch("2026-01-01"), "benchmark":epoch("2026-11-01"), "prior":epoch("2024-10-01")}
PARENT = OUT.parent/"commercial-A-20261209"


def verify_curve(cases, end, expected):
    eligible = [case for case in cases if case["start"] < end]
    finish, failures, phase1 = [], Counter(), 0
    for case in eligible:
        stops = [p for p in case["phases"] if p["passed_at"] <= end]
        require(len(stops) <= 2, "More than two challenge phases")
        last = case["start"]
        for i, phase in enumerate(stops):
            require(phase["stage"] == f"PHASE_{i+1}" and last <= phase["passed_at"] and
                    phase["ending_balance"]+1e-8 >= (27000,26250)[i], "Invalid phase settlement")
            last = phase["passed_at"]
        phase1 += bool(stops)
        if len(stops) == 2:
            finish.append(last-case["start"])
        elif case["failure"] and case["failure_at"] <= end:
            failures[case["failure"]] += 1
    actual = dict(total=len(eligible), full=len(finish), phase1=phase1, failures=dict(failures),
                  curve={str(d): sum(t <= d*DAY for t in finish) for d in (7,14,21,30,60,90)},
                  unresolved=len(eligible)-len(finish)-sum(failures.values()))
    require(all(expected[k] == v for k,v in actual.items()), f"Account first-passage mismatch {actual}")


def verify_accounts():
    curves = 0
    for window, end in CUTOFF.items():
        sheet = read(OUT/f"spot-{window}.json")
        require(sheet["count"] == Counter(e["group"] for e in sheet["events"]), "Spot event group count")
        for arm, detail in sheet["arms"].items():
            for cost, summary in detail["accounts"].items():
                packet = read(OUT/summary["file"])
                verify_curve(packet["cases"], end, summary["score"])
                require(packet["id"]==summary["id"] and packet["score"]==summary["score"], "Spot arm identity")
                curves += 1
                if arm=="parent" and window in ("benchmark","prior"):
                    original = "prior-2024" if window=="prior" else window
                    old = read(PARENT/f"transfer/{original}--eval-loss_room--{cost}.json.gz")
                    for a,b in zip(packet["cases"],old["cases"],strict=True):
                        require(all(a[k]==b[k] for k in ("start","phases","failure","failure_at","entries")),
                                "Parent account differs from the historical reference")
    for window in ("benchmark","prior"):
        end = CUTOFF[window]
        sheet = read(OUT/f"swing-{window}.json")
        for key, item in sheet.items():
            arm,cost = key.split("/")
            path = OUT/f"swing-{window}-{arm}-{cost}.json.gz"
            row = read(path)
            require(item["receipt"]==sha(path) and item["scores"]==row["scores"],"Swing receipt mismatch")
            cases = {c["start"]:c for c in swing_cases(row)}
            cohorts = row["cohorts"]
            rotating = cohorts["rotating"]
            require(rotating==list(range(rotating[0],end-90*DAY+1,5*DAY)), "Five-day purchase clock mismatch")
            for name, dates in cohorts.items():
                verify_curve([cases[t] for t in dates],end,row["scores"][name])
                curves += 1
            for field in ("total","full","unresolved","phase1"):
                require(sum(r[field] for r in row["regimes"].values())==row["scores"]["rotating"][field],
                        "Regime totals differ from purchase cohort")
        for size in (50,100):
            for cost in ("base","combined"):
                row = read(OUT/f"budget-{window}-{size}-{cost}.json.gz")
                cases = {r["start"]:r for r in row["cases"]}
                for name, dates in cohorts.items():
                    verify_curve([cases[t] for t in dates],end,row["scores"][name])
                    curves += 1
    require(measure()==read(OUT/"purchase-coverage.json"),"Retrospective coverage disagrees with traced starts")
    return curves


def verify_sources():
    for p in [OUT/"spot-inputs.json", *sorted(OUT.glob("position-*-inputs.json.gz"))]:
        receipt = read(p)
        panel = OUT/("spot-hourly.csv.gz" if p.name.startswith("spot") else p.name.replace("-inputs.json.gz",".csv.gz"))
        with gzip.open(panel,"rb") as f:
            digest = hashlib.file_digest(f,"sha256").hexdigest()
        require(digest==receipt["normalized_sha256"],"Normalized data digest mismatch")
    for path in sorted(OUT.glob("*.json*")):
        packet = read(path)
        ident = packet.get("identity",packet.get("context",{}))
        for source, expected in ident.get("sources",{}).items():
            require(sha(ROOT/source)==expected, f"Source revision differs for {source} in {path.name}")
    audit = read(OUT/"minute-loss-audit.json")
    require(len(audit["records"])==2 and sum(len(r["sources"]) for r in audit["records"])==40,
            "Incomplete minute audit")
    for r in audit["records"]:
        hour, minute = r["results"]["hourly"],r["results"]["minute_guard"]
        require(hour["failure"]=="DAILY_LOSS" and hour["failure_at"]==r["through"] and minute["failure"] is None
                and hour["day_open"]==minute["day_open"],"Disputed-hour replay differs")


def verify_screens():
    for label, file, trials in (("position","position-train-screen",24),("walk","walk-train",8),
                                ("pair","pairs-train",6),("single","single-train",3),("us-open","us-open-train",4)):
        path = OUT/(file+".json.gz")
        freeze = read(OUT/(label+"-freeze.json"))
        rows = read(path)["rows"]
        require(len(rows)==trials and freeze["development_sha256"]==sha(path), f"{label} discovery digest mismatch")
        def rank(r):
            if "result" in r:
                return -min(r["result"]["halves"]), -r["result"]["profit_factor"]
            base=r["scores"]["base"]
            return -min(base["halves"]), -(base.get("pair",base)["pf"])
        winners = {}
        for r in sorted((r for r in rows if r.get("development_gate",r.get("gate"))),key=rank):
            winners.setdefault(r["candidate"]["family"],r["candidate"])
        require(list(winners.values())==freeze["candidates"], f"{label} frozen nominee mismatch")
        if label in ("single","position"):
            for window in ("prior","internal"):
                name = (f"position-{window}-screen" if label=="position" else f"single-{window}")+".json.gz"
                require([r["candidate"] for r in read(OUT/name)["rows"]]==freeze["candidates"],"Transfer used another spec")
    for path in [*OUT.glob("single-*.json.gz"), OUT/"us-open-train.json.gz", OUT/"pairs-train.json.gz"]:
        for row in read(path)["rows"]:
            for cost, ledger in row["trades"].items():
                arms = ledger if isinstance(ledger,dict) else {"single":ledger}
                for name,trades in arms.items():
                    s = row["scores"][cost]
                    if name!="single":
                        s = s["pair" if name=="pair" else "one_leg"]
                    require(len(trades)==s["n"] and math.isclose(sum(r["net"] for r in trades),s["net"],abs_tol=1e-8),
                            "Booked returns differ from independent ledger sum")
                    for r in trades:
                        require(math.isclose(r["gross"]-r["fees"]-r["slippage"]+r["funding"],r["net"],abs_tol=1e-8),
                                "Round-trip accounting mismatch")


def verify_native():
    native = read(OUT/"native-evaluation.json")
    checks = native["checks"]
    require(native["dispatched"]==0 and len(checks)==12,"Unexpected native preview coverage")
    qty = 0
    for c in checks:
        for plan, cert, independent in zip(c["preview_orders"],c["certificates"],c["native"],strict=True):
            require(plan["id"]==cert["id"] and cert["lots"]==independent["quantityLots"] and
                    not any((plan["dispatch_allowed"],cert["dispatch_allowed"],independent["dispatched"])),
                    "Invalid native entry preview")
            qty+=1
    require(qty==14 and sum(len(r["rejected_exports"]) for r in checks)==5,"Missing native evidence checks")


def verify_retest():
    packet=read(OUT/"retest-train.json.gz")
    for name,scenario in packet["scenarios"].items():
        ledger=scenario["ledger"]
        filled=[r for r in ledger if r["quantity"]>0]
        bounded=sum(r["net"]+min(0,(r["shallow_touch"] or {"net":0})["net"]) for r in ledger)
        require(len(ledger)==scenario["decisions"]==102 and len(filled)==scenario["score"]["n"] and
                len(ledger)-len(filled)==scenario["missed"], "Retest admissions differ")
        require(math.isclose(sum(r["cash"] for r in ledger)/250.,scenario["score"]["net"],abs_tol=1e-8)
                and math.isclose(bounded,scenario["bounded_net_r"],abs_tol=1e-8),f"{name} retest cash mismatch")
    require(not packet["eligible"] and packet["scenarios"]["adverse"]["bounded_net_r"]<0,
            "Resting retest discovery disposition changed")


def verify_adaptive():
    curves=0
    for window in ("benchmark","prior"):
        for generation in ("adaptive","adaptive-native"):
            report=read(OUT/f"{generation}-{window}.json")
            log=read(OUT/f"{generation}-{window}-decisions.json.gz")
            for key,info in report.items():
                arm,cost=key.split("/")
                path=OUT/f"{generation}-{window}-{arm}-{cost}.json.gz"
                require(info["sha256"]==sha(path),"Adaptive receipt hash mismatch")
                packet=read(path)
                cases={r["start"]:r for r in packet["cases"]}
                for period,(cutoff,cohorts) in packet["calendars"].items():
                    for name,times in cohorts.items():
                        score=info["periods"][period]["scores"][name]
                        verify_curve([cases[t] for t in times],cutoff,score)
                        curves+=1
            for record in log["records"]:
                ranks=record.get("indices",record.get("ranks"))
                data=record.get("candidates",record.get("rows"))
                for order in ranks.values():
                    require(len(order)==len(set(order)) and all(0<=i<len(data) for i in order),"Invalid ranking indices")
                if generation=="adaptive":
                    require(all(r["available_at"]==record["at"]+27*3600 for r in data),"Shadow embargo changed")
            for label in log.get("labels",[]):
                if label["published"] is not None:
                    require(label["published"]==max(r[0] for r in label["exits"])+3600 and
                            math.isclose(sum(r[3] for r in label["exits"]),label["net"],abs_tol=1e-8),
                            "Native publication or partial-fill accounting mismatch")
    return curves


def main():
    ledger = {}
    for line in (OUT/"SHA256SUMS").read_text().splitlines():
        digest, name = line.split("  ",1)
        require(name not in ledger and (OUT/name).parent==OUT and sha(OUT/name)==digest, f"Fingerprint mismatch {name}")
        ledger[name]=digest
    require(set(ledger)=={p.name for p in OUT.iterdir() if p.is_file() and p.name!="SHA256SUMS"},
            "Package object missing from checksum ledger")
    curves = verify_accounts()+verify_adaptive()
    verify_sources()
    verify_screens()
    verify_retest()
    verify_native()
    print(f"Verified {len(ledger)} package objects, {curves} account curves, 46 discovery specifications, "
          "two disputed hours and 14 native drafts.")


if __name__ == "__main__":
    main()
