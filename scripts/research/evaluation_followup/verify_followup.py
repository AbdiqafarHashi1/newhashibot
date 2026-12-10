"""Verify the submitted Evaluation receipts, first passages, source identities and native drafts offline."""
from collections import Counter, defaultdict
from datetime import datetime, timezone
import gzip
import hashlib
import math
from pathlib import Path

from purchase_coverage import DAY, OUT, ROOT, measure, read, sha, swing_cases
from selection_diagnostics import calculate as collision_attribution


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
                                ("pair","pairs-train",6),("single","single-train",3),("us-open","us-open-train",4),
                                ("onchain","onchain-train-screen",4)):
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


def verify_chain():
    data=read(OUT/"onchain-train-events.json.gz")
    logs=data["events"]
    identities={(r["tx"],r["index"]) for r in logs}
    require(data["chain_id"]==1 and len(identities)==len(logs)==7188,"Ethereum event identity mismatch")
    cursor=data["first_block"]
    count=0
    for segment in data["pages"]:
        require(segment["first"]==cursor and segment["last"]>=cursor and segment["pool_logs"]<100,
                "Truncated or disjoint Ethereum block coverage")
        cursor=segment["last"]+1
        count+=segment["selected"]
    require(cursor==data["end_block_exclusive"] and count==len(logs),"Incomplete Ethereum coverage")
    require(all(tuple(proof) in identities for proof in data["audited"]) and len(data["audited"])==12,
            "Missing independent node checks")
    verify_dex(logs)


def verify_dex(logs):
    packet = read(OUT/"dex-flow-coverage.json")
    sources = {Path(__file__).with_name("dex_flow.py"), OUT/"DEX_FLOW.md",
               OUT/"onchain-train-screen.json.gz", OUT/"onchain-train-events.json.gz"}
    require(packet["sources"] == {p.name: sha(p) for p in sources}, "DEX inputs changed")
    weth = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"
    usdc = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"
    pools = {500: "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640",
             3000: "0x8ad599c3a0ff1de082011efddc58f1908eb6e6d8"}
    require(len(packet["binding"]) == len(pools) and
            {b["fee"]: b["pool"] for b in packet["binding"]} == pools and
            all(b["tokens"] == [usdc,weth] and b["block"] == 21573387 and
                b["factory"] == "0x1f98431c8ad98523631ae4a59f267346ea31f984" for b in packet["binding"]),
            "DEX pool binding mismatch")
    broad = sorted(t for t in read(OUT/"onchain-train-screen.json.gz")["large_hours"] if t >= epoch("2025-01-01"))
    require([r["hour"] for r in packet["hours"]] == broad and len(broad) == 86, "DEX hour coverage mismatch")
    collateral = {t: defaultdict(int) for t in broad}
    for log in logs:
        t = log["timestamp"] // 3600 * 3600
        if t in collateral and log["collateral"] == weth and log["receive_a_token"] is False:
            collateral[t][log["tx"]] += int(log["collateral_units"])
    seen, qualified = set(), []
    total_tx = matched_tx = pages = 0
    for hour in packet["hours"]:
        seized = collateral[hour["hour"]]
        sold = defaultdict(int)
        for swap in hour["swaps"]:
            tx = swap["tx"]
            key = tx, swap["index"]
            require(key not in seen and tx in seized and swap["pool"] in pools.values() and
                    int(swap["weth_delta"]) > 0 and int(swap["usdc_delta"]) < 0, "Invalid DEX sale attribution")
            seen.add(key)
            sold[tx] += int(swap["weth_delta"])
        amount = sum(seized.values())
        cap = sum(min(seized[tx], units) for tx, units in sold.items())
        eligible = bool(amount and 2*cap >= amount)
        require((len(seized), len(sold), amount, cap, eligible) ==
                (hour["liquidation_txs"], hour["matched_txs"], int(hour["seized_weth_wei"]),
                 int(hour["upper_sale_wei"]), hour["eligible"]), "DEX transaction bound differs")
        if eligible:
            qualified.append(hour["hour"])
        total_tx += len(seized)
        matched_tx += len(sold)
        pages += len(hour["pages"])
    require(total_tx == 3689 and matched_tx == 599 and pages == 171 and
            len(qualified) == packet["qualified_hours"] == 9 and packet["discovery_admissible"] is False,
            "DEX discovery disposition differs")
    calendar = read(OUT/"adaptive-benchmark-static-base.json.gz")["calendars"]["discovery"][1]["rotating"]
    def count(times, start):
        return sum(start <= t+7200 < start+30*DAY for t in times)
    purchases = [dict(start=t, eligible_hours=count(qualified,t), broad_hours=count(broad,t)) for t in calendar]
    require(packet["purchases"] == purchases and len(calendar) == 56 and
            sum(r["eligible_hours"] > 0 for r in purchases) == 8, "DEX purchase coverage differs")


def verify_adaptive():
    curves=0
    require(collision_attribution()==read(OUT/"selection-diagnostics.json"),"Matched rank attribution differs")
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
            if generation=="adaptive-native":
                settled=sorted((r for r in log["labels"] if r["published"] is not None),key=lambda r:r["published"])
                cursor=0
                history=[]
                for record in log["records"]:
                    now=record["at"]
                    while cursor<len(settled) and settled[cursor]["published"]<=now:
                        history.append(settled[cursor])
                        cursor+=1
                    history=[r for r in history if r["created"]>=now-90*DAY]
                    perf=defaultdict(list)
                    costs=defaultdict(list)
                    for r in history:
                        engine=r["engine"]
                        for key in (engine,(engine,r["alignment"],r["expansion"]),(engine,r["symbol"])):
                            perf[key].append(max(-3.,min(3.,r["net"]/r["risk"])))
                        costs[engine].append(r["friction"])
                    scores=[]
                    for r in record["rows"]:
                        engine=r["engine"]
                        base=perf[engine]
                        group=perf[engine,record["trend"]*r["side"],record["expansion"]]
                        asset=perf[engine,r["symbol"]]
                        market=(sum(group)+8*sum(base)/(12+len(base)))/(8+len(group))
                        estimate=(sum(asset)+12*market)/(12+len(asset))
                        if base:
                            estimate-=r["cost"]-sum(costs[engine])/len(base)
                        require(r["n"]==len(base) and math.isclose(estimate,r["score"],abs_tol=1e-10),
                                "Native rank used information outside its causal observation set")
                        scores.append(r["score"])
                    require(record["ranks"]["native-rank"]==sorted(range(len(scores)),key=lambda i:-scores[i]),
                            "Submitted native priority differs from its scores")
    return curves


def verify_deadline():
    curves = 0
    for window in ("benchmark","prior"):
        offers = read(OUT/f"adaptive-{window}-decisions.json.gz")["records"]
        settled = read(OUT/f"adaptive-native-{window}-decisions.json.gz")["labels"]
        market = {r["at"]: r for r in offers if len(r["candidates"]) > 1}
        pools = {}
        for at,r in market.items():
            history = defaultdict(list)
            for lab in settled:
                if lab["published"] is None or lab["published"] > at or lab["created"] < at-90*DAY:
                    continue
                e = lab["engine"]
                for key in (e,(e,lab["alignment"],lab["expansion"]),(e,lab["symbol"])):
                    history[key].append((lab["closed"]-lab["created"],lab["net"]/lab["risk"]))
            pools[at] = history
        for cost in ("base","combined"):
            packet = read(OUT/f"deadline-{window}-{cost}.json.gz")
            control = read(OUT/f"adaptive-{window}-static-{cost}.json.gz")
            require(packet["calendars"] == control["calendars"] and packet["stress"] == control["stress"],
                    "Phase-target comparison differs from static execution or calendar")
            cases = {c["start"]:c for c in packet["cases"]}
            for period,(end,schedules) in packet["calendars"].items():
                for name,times in schedules.items():
                    expected = packet["scores"][period][name]
                    verify_curve([cases[t] for t in times],end,expected)
                    curves += 1
                a,b = (r["scores"][period]["rotating"] for r in (packet,control))
                require(packet["comparison"][period]["delta_counts"] ==
                        [a["full"]-b["full"], a["curve"]["30"]-b["curve"]["30"]], "Incorrect paired purchase changes")
            for start,case in cases.items():
                deadline = start+30*DAY
                for dec in case["signals"]:
                    at,observed = dec["at"],dec["offer_at"]
                    require(start <= at < deadline and at-observed == packet["stress"].get("delay_entry",0)*3600,
                            "Decision outside the purchase deadline or original offer clock")
                    record = market[observed]
                    stage2 = bool(case["phases"] and case["phases"][0]["passed_at"] <= at)
                    require(dec["stage"] == ("PHASE_2" if stage2 else "PHASE_1"),"Wrong phase at ranking")
                    equity = dec["equity"]
                    sprint = (equity-25000)/25000 >= .02
                    fraction = (.0195 if stage2 else .022) if sprint else (.0145 if stage2 else .0165)
                    require(math.isclose(equity*fraction,dec["nominal_risk"],abs_tol=1e-8),"Incorrect phase risk")
                    gap = ((26250 if stage2 else 27000)-equity)/dec["nominal_risk"]
                    require(gap > 0, "Rank override after target")
                    eligible = []
                    for c in record["candidates"]:
                        identity = f"{observed}:{c['symbol']}:{c['engine']}:{c['side']}".encode()
                        draw = int.from_bytes(hashlib.sha256(identity).digest()[:4],"big") / 2**32
                        if draw >= packet["stress"].get("missed",0):
                            eligible.append(c["i"])
                    require(eligible == [v[0] for v in dec["scores"]], "Changed offer or adverse miss")
                    for i,probability,progress in dec["scores"]:
                        c = record["candidates"][i]
                        e = c["engine"]
                        p,delta = 0.,0.
                        for key,n in ((e,12),((e,c["side"]*record["trend"],record["expansion"]),8),((e,c["symbol"]),12)):
                            observations = pools[observed][key]
                            timely = [r for dt,r in observations if dt <= deadline-observed]
                            denom = len(observations)+n
                            p = (n*p + sum(r>=gap for r in timely))/denom
                            delta = (n*delta + sum(min(gap,max(-3.,r)) for r in timely))/denom
                        require(math.isclose(p,probability,abs_tol=1e-10) and math.isclose(delta,progress,abs_tol=1e-10),
                                "Phase-target ranking used unavailable outcomes or incorrect remaining time")
                    require(dec["order"] == [r[0] for r in sorted(dec["scores"],key=lambda r:(-r[1],-r[2]))],
                            "Phase-target decision differs from the frozen two-score priority")
    return curves


def main():
    ledger = {}
    for line in (OUT/"SHA256SUMS").read_text().splitlines():
        digest, name = line.split("  ",1)
        require(name not in ledger and (OUT/name).parent==OUT and sha(OUT/name)==digest, f"Fingerprint mismatch {name}")
        ledger[name]=digest
    require(set(ledger)=={p.name for p in OUT.iterdir() if p.is_file() and p.name!="SHA256SUMS"},
            "Package object missing from checksum ledger")
    curves = verify_accounts()+verify_adaptive()+verify_deadline()
    verify_sources()
    verify_screens()
    verify_retest()
    verify_chain()
    verify_native()
    print(f"Verified {len(ledger)} package objects, {curves} account curves, 50 signal specifications, "
          "three adaptive generations, 7,188 Ethereum events, nine qualifying DEX hours, "
          "two disputed hours and 14 native drafts.")


if __name__ == "__main__":
    main()
