"""Compare the authenticated preview's pricing engine to two independent, retained ordered-quote tapes."""
from collections import Counter
import json
from pathlib import Path
import subprocess

from quotes import CACHE, HERE, OUT, atomic_json, checksum, claim_usage, month_bounds
from session_study import REPORT, SCENARIOS, read_gz
from study import fingerprint
from ticks import merge_ranges, read_ticks
import numpy as np


def main():
    for month in ("2026-04", "2026-05"):
        for market in ("gold", "fx"):
            claim_usage(CACHE, market, *month_bounds(month), "development", "Mission-C")
    cfg = dict(scope="gold", rule="follow_flow", target=1., hold=120)
    gold = read_gz(REPORT / "flow-transfer-ordered.json.gz")["new_events"]
    flow_id = fingerprint(cfg)[:12]
    gold = [dict(e, key=flow_id) for e in gold if e["identity"].split(":")[1] == flow_id]
    frozen = read_gz(OUT / "events-transfer.json.gz")["events"]
    ordered = read_gz(OUT / "ticks-transfer.json.gz")["outcomes"]
    fx = [dict(e, outcomes=ordered[e["identity"]]) for e in frozen if e["symbol"] == "EURUSD"]
    configs = {fingerprint(c)[:12]: c for c in json.loads((OUT / "frozen.json").read_text())}
    configs[flow_id] = cfg
    manifest = json.loads((OUT / "data-manifest.json").read_text())["inputs"]
    counts, discrepancies, pins, seen_ids = {}, [], {}, []
    max_difference = 0.
    with subprocess.Popen(["node", str(HERE / "subscriber-parity.mjs")], text=True,
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE) as worker:
        for symbol, batch in (("XAUUSD", gold), ("EURUSD", fx)):
            counts[symbol] = Counter()
            ranges = merge_ranges(batch, configs)
            sources = sorted([r for r in manifest if r["symbol"] == symbol and r["month"] in ("2026-04","2026-05")],
                             key=lambda r: r["month"])
            ticks = np.concatenate([read_ticks(symbol, ranges, r) for r in sources])
            pins.update({symbol+"-"+r["month"]:r["archive_sha256"] for r in sources})
            for e in batch:
                at, risk, entry, side = e["at"] * 60000, e["risk"], e["entry"], e["side"]
                config = configs[e["key"]]
                end = at + config["hold"] * 60000
                i,j = ticks[:,0].searchsorted([at,end+60000])
                plan = dict(id=e["identity"], symbol=symbol, source="exness_raw_spread", feed_id="Exness Raw Spread",
                            side="buy" if side==1 else "sell", confirmed_ms=at, entry_deadline_ms=at+16*60000,
                            exit_ms=end, entry=entry, zone_low=entry-.35*risk,zone_high=entry+.35*risk,
                            stop=entry-side*risk, target=entry+side*risk*config["target"])
                worker.stdin.write(json.dumps(dict(plan=plan,ticks=ticks[i:j].tolist(),asOf=end+60000),separators=(",",":"))+"\n")
                worker.stdin.flush()
                live = json.loads(worker.stdout.readline())
                seen_ids.append(e["identity"])
                for key, _, _ in SCENARIOS:
                    a, b = e["outcomes"][key], live[key]
                    states = {"invalid_before_arrival":"INVALID_BEFORE_ENTRY","unresolved_gap":"DATA_GAP"}
                    delta = abs(b["net_r"] - a["net_r"]) if b["net_r"] is not None and "net_r" in a else 0.
                    max_difference = max(max_difference, delta)
                    if (states.get(a["state"], a["state"].upper()) != b["state"] or
                        ("net_r" in a) != (b["net_r"] is not None) or delta>1e-9 or
                        ("net_r" in a and (b["entry_ms"] != a["first_quote_ms"] or b["net_win"] != (a["net_r"]>0)))):
                        discrepancies.append(dict(id=e["identity"],scenario=key,python=a,typescript=b))
                    counts[symbol][b["state"]] += 1
        worker.stdin.close()
        if worker.wait(timeout=20):
            raise ValueError("Pricing worker failed")
    result = dict(phase="transfer",sources=pins,confirmed_ids=seen_ids,scenario_counts=counts,maximum_net_r_difference=max_difference,
                  discrepancies=discrepancies,assumed_receipt="confirmation time in both models; customer delivery unobserved",
                  code={p.name: checksum(p) for p in (Path(__file__),HERE/"subscriber-parity.mjs",
                    Path("supabase/functions/_shared/vip-forex-subscriber.ts"))})
    atomic_json(REPORT / "subscriber-parity.json",result)
    print(len(seen_ids),"plans",sum(sum(c.values()) for c in counts.values()),"scenarios",len(discrepancies),"discrepancies")
    if discrepancies:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
