"""Verify the continuation and the original frozen manifest without downloading market data."""
from collections import Counter
import gzip
import hashlib
import json
from math import isclose
from pathlib import Path
import subprocess

from portfolio import select_events

ROOT = Path("docs/research/commercial-C-20261210")
OLD = ROOT.with_name("commercial-C-20261209")
BASE = "d89ea90aef4eabfb496a73cb27f589bfb486e020"
ARCHIVED_CONTINUATION = "b98d31f53cab0c98e1c102a92f9ae0392bc99ca8"
SCENARIOS = ("0","5","15","5_stress","15_stress")


def read(path):
    if path.suffix == ".gz":
        with gzip.open(path) as file:
            return json.load(file)
    return json.loads(path.read_text())


def near(actual, expected):
    if expected is None:
        assert actual is None
    else:
        assert isclose(actual,expected,rel_tol=1e-9,abs_tol=1e-8),(actual,expected)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def economics(rows, key, summary):
    outcomes = [e["outcomes"][key] for e in rows]
    vals = [o["net_r"] for o in outcomes if "net_r" in o]
    wins, losses = [v for v in vals if v>0], [v for v in vals if v<0]
    assert len(vals)==summary["completed"] and len(wins)==summary["wins"] and len(losses)==summary["losses"]
    assert len(vals)-len(wins)-len(losses)==summary["breakeven"]
    assert Counter(o["state"] for o in outcomes)==summary["states"]
    near(summary["net_r"],sum(vals))
    near(summary["expectancy_r"],sum(vals)/len(vals) if vals else None)
    near(summary["win_rate"],len(wins)/len(vals) if vals else None)
    near(summary["profit_factor"],-sum(wins)/sum(losses) if losses else None)
    if "frequency" in summary:
        freq=summary["frequency"]
        assert freq["total"]==len(vals)
        near(freq["average"],len(vals)/freq["days"])


def check(summary, selected):
    for k in SCENARIOS:
        economics(selected,k,summary["scenarios"][k])
    economics(selected,"5",summary)
    assert summary["calendar_deliveries"] is None
    for month,v in summary["monthly"].items():
        economics([e for e in selected if e["day"].startswith(month)],"5",v)
    if "daily" in summary:
        assert set(e["day"] for e in selected)<=set(summary["daily"])
        assert len(summary["daily"])==summary["frequency"]["days"]
        for day,v in summary["daily"].items():
            economics([e for e in selected if e["day"]==day],"5",v)


def ledger(r):
    events=r["events"]
    assert len({e["identity"] for e in events})==len(events)
    assert all(e["watch"]<=e["at"] and e["risk"]>0 and e["entry"]>0 and e["side"] in (1,-1) for e in events)
    kept,rejected=select_events(events)
    assert r["selected_ids"]==[e["identity"] for e in kept]
    assert r["rejected"]==rejected and len(kept)==r["selected"]
    check(r,kept)
    return len(events)


def main():
    original = 0
    for line in (OLD/"SHA256SUMS").read_text().splitlines():
        expected,path=line.split(maxsplit=1)
        blob=subprocess.check_output(["git","show",BASE+":"+path])
        assert hashlib.sha256(blob).hexdigest()==expected,path
        original+=1
    configs=set()
    discovery=0
    rows=0
    bundles=0
    for path in sorted(ROOT.glob("*.json.gz")):
        if path.name.startswith(("adaptive-", "payoff-")):
            continue
        report=read(path)
        summary=read(path.with_name(path.name.removesuffix(".json.gz")+"-summary.json"))
        if "trials" in report:
            assert len(summary)==len(report["trials"])
            for t,s in zip(report["trials"],summary,strict=True):
                assert t["trial"] not in configs and t["trial"]==s["trial"] and t["candidate"]==s["candidate"]
                configs.add(t["trial"])
                discovery+=int("discovery" in path.name)
                r=t["result"]
                assert all(r[k]==v for k,v in s.items() if k not in ("trial","candidate"))
                rows+=ledger(r)
        elif "new_events" in report:
            assert digest(OLD/"events-transfer.json.gz")==summary["frozen_events_sha256"]
            assert digest(OLD/"ticks-transfer.json.gz")==summary["frozen_ticks_sha256"]
            assert digest(ROOT/"flow-gold-transfer.json.gz")==summary["flow_tape_sha256"]
            tape=read(OLD/"ticks-transfer.json.gz")["outcomes"]
            frozen=read(OLD/"events-transfer.json.gz")["events"]
            for e in frozen:
                e["outcomes"]=tape[e["identity"]]
            new={e["identity"]:e for e in report["new_events"]}
            assert len(new)==len(report["new_events"])
            original_arms=read(ROOT/"flow-gold-transfer.json.gz")["trials"]
            arms={t["candidate"]["rule"]:[new[e["identity"]] for e in t["result"]["events"]] for t in original_arms}
            gold=[e for e in frozen if e["symbol"]=="XAUUSD"]
            arms.update(three_gold=gold, four_frozen=frozen, gold_plus_flow=gold+arms["follow_flow"],four_plus_flow=frozen+arms["follow_flow"])
            for name,events in arms.items():
                kept,_=select_events(events)
                assert [e["identity"] for e in kept]==report["selections"][name]
                check(summary["arms"][name],kept)
            for base,combo in (("three_gold","gold_plus_flow"),("four_frozen","four_plus_flow")):
                added=set(report["selections"][combo])-set(report["selections"][base])
                removed=set(report["selections"][base])-set(report["selections"][combo])
                assert added==set(report["incremental"][combo]["added"])
                assert removed==set(report["incremental"][combo]["displaced"])
            rows+=len(new)
        else:
            assert summary["receipt_sha256"]==digest(path) and set(report)==set(summary["arms"])
            for name,r in report.items():
                assert all(r[k]==v for k,v in summary["arms"][name].items())
                rows+=ledger(r)
        bundles+=1
    parity=read(ROOT/"subscriber-parity.json")
    assert len(set(parity["confirmed_ids"]))==len(parity["confirmed_ids"])==100
    assert sum(sum(c.values()) for c in parity["scenario_counts"].values())==500
    assert not parity["discrepancies"] and parity["maximum_net_r_difference"]<1e-9
    assert discovery==42 and len(configs)==45
    if (ROOT/"position-decision.json").exists():
        from position_build import BLOCKS
        position=[read(ROOT/f"position-{p}-ordered.json.gz") for p in BLOCKS]
        admitted=[e for b in position for e in b["rising"]["events"] if e["identity"] in b["rising"]["selected_ids"]]
        decision=read(ROOT/"position-decision.json")
        economics(admitted,"5",decision["pooled"])
        pooled=decision["pooled"]
        assert decision["passed"]==(pooled["completed"]>=30 and (pooled["profit_factor"] or 0)>=1.5 and
            (pooled["win_rate"] or 0)>=.65 and all(b["rising"]["completed"]>=10 and b["flat_or_falling"]["completed"]>0 and
            b["rising"]["expectancy_r"]>b["flat_or_falling"]["expectancy_r"] and
            all(b["rising"]["scenarios"][k]["net_r"]>0 for k in ("5_stress","15_stress")) for b in position))
    from verify_adaptive import verify
    policies=verify(economics,near)
    from ranking_bound import run as ranking_bound
    assert ranking_bound(persist=False)==read(ROOT/"ranking-bound.json")
    from verify_payoff import verify as verify_payoff
    archived, subsets, confirmations=verify_payoff()
    manifest = ROOT/"SHA256SUMS"
    saved_manifest = subprocess.check_output(["git", "show", f"{ARCHIVED_CONTINUATION}:{manifest}"])
    assert manifest.read_bytes() == saved_manifest
    for line in saved_manifest.decode().splitlines():
        expected, path = line.split(maxsplit=1)
        # Recompute the immutable study inputs locally. Its evolving scanner and test
        # implementations are identified by the exact source revision used at the time.
        if path.startswith("docs/research/"):
            actual = digest(Path(path))
        else:
            source = subprocess.check_output(["git", "show", f"{ARCHIVED_CONTINUATION}:{path}"])
            actual = hashlib.sha256(source).hexdigest()
        assert actual == expected, path
    print(f"Verified {original} historical blobs, {bundles} strategy ledgers, {discovery} discovery cells, {len(configs)-discovery} transfer cells, {rows} event rows, {policies} policy-fold replays, five exact ranking bounds and 500 subscriber parity comparisons.")
    print(f"Reconciled {archived} payoff decisions, {subsets} complementary subsets, 15 original portfolios and {confirmations} additional ordered confirmations.")


if __name__=="__main__":
    main()
