"""Join the persistent local Evaluation planner to native signal, sizing and MT5 command fixtures."""
import json
import math
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
import subprocess
import sys

from paths import OUT, PARENT, ROOT


def snapshot(at, stage, **updates):
    return dict(dict(environment="DEMO", account_id="fixture-account", challenge_id="fixture-purchase",
                     provider_program="CFT_2STEP", provider_status="ACTIVE", provider_stage=stage, as_of=at,
                     starting_balance=25000, day_open_balance=25000, day_open_at=(at-300)//86400*86400+300,
                     equity=25000, balance=25000, liquidatable_equity=25000, settlement_complete=True,
                     positions=[], pending_orders=0, ack_ids=[], gross_notional=0, booked_month_profit=0,
                     closed_sequence=0, closed_since_cursor=[], provider_entries_allowed=True), **updates)


def mt5_export(packet):
    at = packet["boundary"]+5
    stamp = datetime.fromtimestamp(at,timezone.utc).isoformat()
    broker, owner, bridge = "fixture-terminal", "fixture-owner", "fixture-bridge"
    rules = dict(firm_profile="CFT_2STEP", account_stage=packet["stage"], adapter="MT5_BRIDGE",
                 execution_account_id="fixture-account", customer_id=owner, profile_revision="fixture-revision",
                 policy_version="fixture-version")
    account = dict(id="fixture-account", customer_id=owner, policy_overrides=dict(approved_prop_rules=rules),
                   provider="MT5_PROP", provider_account_identity=broker, environment="demo", enabled=True,
                   execution_enabled=True, immutable_identity="fixture-identity", account_mode="PROP_EVALUATION",
                   policy_version="fixture-version", policy_profile_id="fixture-policy")
    terminal = dict(id=broker,user_id=owner,bridge_id=bridge,operational=True,execution_enabled=True,
                    provider_health="healthy",last_heartbeat_at=stamp)
    specs, quotes = [], []
    for s, reference in packet["reference"].items():
        venue = s.replace("USDT", "USD")
        binding = dict(account_id=broker,canonical_symbol=venue,broker_symbol=venue+".demo")
        specs.append(dict(binding,contract_size=1,volume_step=.001,volume_min=.001,volume_max=1e7,fill_policies=["ioc"]))
        quotes.append(dict(binding,owner_id=owner,bridge_id=bridge,last_update_at=stamp,market_open=True,stale=False,
                           bid=reference*.9998,ask=reference*1.0002))
    return dict(challenge_id="fixture-purchase",account=account,mt5_accounts=[terminal],
                mt5_symbol_specs=specs,mt5_market_data_latest=quotes)


def local_order(packet, verify_rejections):
    sys.path.insert(0, str(ROOT/"scripts/execution"))
    from crypto_prop_evaluation import evaluate
    at, stage = packet["boundary"], packet["stage"]
    evidence = mt5_export(packet)
    state, _ = evaluate(None, dict(expected_revision=0, snapshot=snapshot(at-15, "PHASE_1"), native_mt5={}), at-15)
    if stage == "PHASE_2":
        state, review = evaluate(state, dict(expected_revision=1, snapshot=snapshot(at-12, "PHASE_1",
            balance=27000, equity=27000, liquidatable_equity=27000)), at-12)
        confirmation = dict(id="stage-2", from_account_id="fixture-account", to_account_id="fixture-account",
                            review_id=review["review"]["id"], from_stage="PHASE_1", to_stage=stage,
                            challenge_id="fixture-purchase", approved_at=at-10)
        state, _ = evaluate(state, dict(expected_revision=2, snapshot=snapshot(at-10, stage),
                                        provider_confirmation=confirmation), at-10)
    quotes = {s: dict(reference=v, venue_symbol=s.replace("USDT", "USD")+".demo", observed_at=at+5)
              for s, v in packet["reference"].items()}
    request = dict(expected_revision=state["revision"], snapshot=snapshot(at+5, stage),
                   market=packet["market"], quotes=quotes, native_mt5=evidence)
    _, result = evaluate(state, request, at+5)
    rejected = {}
    if verify_rejections:
        for label in ("missing-export","stale-quote","foreign-terminal","duplicate-grid","wrong-broker-symbol"):
            changed = deepcopy(evidence)
            bad = dict(request, native_mt5=changed)
            if label == "missing-export":
                del bad["native_mt5"]
            elif label == "stale-quote":
                for row in changed["mt5_market_data_latest"]:
                    row["stale"] = True
            elif label == "foreign-terminal":
                changed["mt5_accounts"][0]["user_id"] = "other-owner"
            elif label == "duplicate-grid":
                changed["mt5_symbol_specs"] *= 2
            else:
                for row in changed["mt5_market_data_latest"]:
                    row["broker_symbol"] += ".wrong"
            try:
                evaluate(state,bad,at+5)
            except ValueError as exc:
                rejected[label] = str(exc)
            else:
                raise ValueError(f"Native fixture accepted {label}")
    return dict(orders=result["orders"],certificates=result["native_mt5_certificates"],rejections=rejected)


def main():
    from evaluation_replay import HOUR, digest, identity, market, read_json
    from data import atomic_json
    tape, dates, sources = market("train")
    cases = read_json(PARENT/"evaluation/V1--base.json.gz")["cases"]
    entries = sorted((e for c in cases for e in c["entries"] if dates[0] <= e["at"] < dates[-1]),
                     key=lambda e: e["at"])
    selected = {}
    for e in entries:
        selected.setdefault((e["engine"], e["side"]), e["at"])
    packets = []
    for t in sorted(set(selected.values())):
        bars = {s: [tape.trade[s][i] for i in range(t-1800*HOUR, t, HOUR)] for s in tape.symbols}
        quotes = {s: tape.trade[s][t]["o"] for s in tape.symbols}
        for stage in ("PHASE_1", "PHASE_2"):
            packets.append(dict(boundary=t, stage=stage, market=bars, reference=quotes))
    tool = Path(__file__).with_name("native_fixture.ts")
    child = subprocess.run(["node", "--import", "tsx", str(tool)], input=json.dumps(packets),
                           capture_output=True, text=True, check=True, cwd=ROOT)
    local = subprocess.run([sys.executable, __file__, "--planner-fixture"], input=json.dumps(packets),
                           capture_output=True, text=True, check=True, cwd=ROOT)
    checks = []
    for packet, native, observed in zip(packets, json.loads(child.stdout), json.loads(local.stdout), strict=True):
        planned = observed["orders"]
        for p, n, cert in zip(planned, native, observed["certificates"], strict=True):
            if (p["symbol"] != n["symbol"] or p["strategy"] != n["strategy"] or p["dispatch_allowed"]
                    or n["dispatched"] or n["side"] != (1 if p["side"] == "long" else -1)):
                raise ValueError("Different admission or adapter identity")
            target = p["estimated_fill"]+n["side"]*abs(p["estimated_fill"]-p["stop_loss"])*p["exit_policy"]["target_r"]
            vals = [(p[k], n[j]) for k, j in (("quantity", "quantity"), ("estimated_fill", "fill"),
                                                ("stop_loss", "stop"), ("risk_fraction", "risk"))]
            if not all(math.isclose(a, b, rel_tol=1e-8) for a, b in vals+[(target, n["takeProfit"])]) or n["quantityLots"] > p["quantity"]+1e-9:
                raise ValueError("Native size, stop, target or fee-adjusted exposure differs")
            expected_quote = p["reference"]*(1+n["side"]*.0002)
            if (cert["id"] != p["id"] or cert["dispatch_allowed"] or cert["lots"] != n["quantityLots"]
                    or cert["risk_ceiling_usd"] != n["authorizedRiskAmount"]
                    or not math.isclose(cert["executable_quote"],expected_quote,rel_tol=1e-12)):
                raise ValueError("Operator certificate differs from native lot, quote side or account risk")
        checks.append(dict(stage=packet["stage"], at=packet["boundary"], market_digest=digest(packet["market"]),
                           preview_orders=planned, native=native, certificates=observed["certificates"],
                           rejected_exports=observed["rejections"]))
    if len(selected) != 6 or not all(r["native"] for r in checks):
        raise ValueError("Fixture did not exercise all three engines in both directions")
    deps = [Path(__file__), tool, ROOT/"scripts/execution/crypto_prop_evaluation.py",
            ROOT/"scripts/execution/crypto-prop-evaluation-mt5.ts",
            ROOT/"scripts/execution/crypto_prop_admin.py", ROOT/"v2/execution/prop-multi/router.py",
            *[ROOT/"supabase/functions/_shared"/f for f in ("cell47-mt5.ts", "cell47-profile.ts", "cell47-planner.ts",
                                                           "cell47-signals.ts", "mt5-phase-e-execution.ts")]]
    atomic_json(OUT/"native-evaluation.json", dict(context=identity(deps), archive_inputs=sources, checks=checks,
                scope="Historical Binance candles and next open, fixture balances, execution permission, quote and lot grid",
                dispatched=0))
    print(len(checks), "phase/boundary checks and", sum(len(r["native"]) for r in checks), "matched native drafts")


if __name__ == "__main__":
    if sys.argv[1:] == ["--planner-fixture"]:
        print(json.dumps([local_order(p, i==0) for i,p in enumerate(json.load(sys.stdin))]))
    else:
        main()
