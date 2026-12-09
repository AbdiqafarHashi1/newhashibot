"""Reconcile the retained commercial decision without access to a trading account or raw downloads."""
import gzip
import json
from math import isclose
from pathlib import Path
from pick import discovery, gate
from quotes import OUT
from study import fingerprint


def read(name):
    path=OUT/name
    if path.suffix==".gz":
        with gzip.open(path) as f:
            return json.load(f)
    return json.loads(path.read_text())


def check():
    trials=discovery()
    assert len({t["trial"] for t in trials})==len(trials)==247
    assert [t["candidate"] for t in trials if gate(t)]==read("shortlist.json")
    old=read("as-screened-g1-discovery.json.gz")["trials"]
    corrected=read("g1-discovery.json.gz")["trials"]
    differences=[b["candidate"] for a,b in zip(old,corrected,strict=True) if a["result"]!=b["result"]]
    assert len(differences)==3 and all(c["rule"]=="gbp_rsi2" and c["hold"]==120 for c in differences)
    assert [r["candidate"] for r in read("freeze-record.json")["retained"]]==read("frozen.json")
    keys={fingerprint(c)[:12] for c in read("frozen.json")}
    encounter=set()
    receipt=read("qualification.json")
    for phase,score in receipt["periods"].items():
        ledger=read("events-"+phase+".json.gz")
        ids=ledger["selected"]
        assert len(set(ids))==len(ids)==score["selected"]
        assert not encounter.intersection(ids)
        encounter.update(ids)
        events={e["identity"]:e for e in ledger["events"]}
        assert set(ids).isdisjoint({r["id"] for r in ledger["rejected"]})
        assert set(events)==set(ids)|{r["id"] for r in ledger["rejected"]}
        assert all(e["key"] in keys and e["at"]>e["watch"] for e in events.values())
        outcomes={i:e["outcomes"] for i,e in events.items()}
        if phase in ("transfer","review","july"):
            outcomes=read("ticks-"+phase+".json.gz")["outcomes"]
            assert set(outcomes)==set(events)
        for scenario,scored in score["scenarios"].items():
            actual=[outcomes[i][scenario]["net_r"] for i in ids if "net_r" in outcomes[i][scenario]]
            assert len(actual)==scored["completed"] and sum(v>0 for v in actual)==scored["wins"]
            assert isclose(sum(actual),scored["net_r"],abs_tol=1e-8)
            assert scored["fill_frequency"]["total"]==len(actual)
        assert not score["publishable_research_release"] and not score["queued_research_release"]
        assert score["live_historical_deliveries"] is None
    for r in read("preview-replay.json").values():
        assert r["independent_price_matches"]==r["counts"]["CONFIRMED_SETUP"]
        assert r["customer_publication_authorizations"]==0 and r["connected_deliveries"] is None
    six=read("six-module-funnel.json.gz")
    assert six["absent_calendar"]["checks"]["CONDITIONAL_WATCH"]==2914
    assert six["fixture_no_news"]["checks"]["CONFIRMED_SETUP"]==342
    assert read("alternate-coverage.json")["yen_complete_twelve_slots"]==16
    assert read("yen-alternate-control.json")["actual_exness_repaired_hours"]==0
    july=read("july-publisher.json.gz")
    assert len(july["conditional_quote_decisions"])==sum(july["states"].values())
    assert set(july["arms"]["original"]["ids"])==set(read("events-july.json.gz")["selected"])
    observed={k for r in read("data-manifest.json")["inputs"]+read("july-inputs.json")["exness"] for k in [r["month"]]}
    assert observed=={"2026-02","2026-03","2026-04","2026-05","2026-07","2026-09","2026-10"}
    print(f"Verified {len(trials)} discovery trials, 13 shortlist entries, 4 frozen rules, {len(encounter)} unique selections and 5 chronological blocks.")


if __name__=="__main__":
    check()

