"""Run the frozen PAXG follower on later development blocks using only its two named sources."""
import argparse
import json

from flow_study import FlowEntries
from flow_transfer_ticks import price_ordered
from market import Panel, PERIODS
from paper import Replay
from portfolio import select_events
from quotes import CACHE, HERE, OUT, atomic_json, checksum, claim_usage, month_bounds, prepare
from session_study import REPORT, SCENARIOS, summarize
from spot_flow import MONTHS, fetch_phase
from study import compressed, fingerprint

BLOCKS = {"july": ("2026-07", "2026-07-06", "2026-08-01"),
          "september": ("2026-09", "2026-09-08", "2026-09-30")}


def run(period):
    month, start, end = BLOCKS[period]
    MONTHS[period] = [month]
    PERIODS[period] = ([month], start, end)
    for market in ("gold", "crypto"):
        claim_usage(CACHE, market, *month_bounds(month), "development", "Mission-C")
    fetch_phase(period, ["PAXGUSDT"])
    manifest = (json.loads((OUT / "july-inputs.json").read_text())["exness"] if period == "july" else
                json.loads((OUT / "data-manifest.json").read_text())["inputs"])
    prior = next(r for r in manifest if r["symbol"] == "XAUUSD" and r["month"] == month)
    source = prepare(("XAUUSD", month), {}, {("XAUUSD", month): prior})
    panel = Panel(period, symbols=["XAUUSD"])
    replay, setup = Replay(panel), FlowEntries(panel)
    arms, funnel = {}, {}
    for arm in ("follow_flow", "opposite_flow", "price_only"):
        config = dict(scope="gold", rule=arm, hold=120, target=1.)
        parents, funnel[arm] = setup.entries("gold", arm != "price_only")
        rows = []
        for parent in parents:
            e = dict(parent)
            if arm == "opposite_flow":
                e.update(side=-e["side"], entry=e["opposite_entry"])
            e["identity"] = f"exchange-flow-v1:{fingerprint(config)[:12]}:{e['symbol']}:{e['side']}:{e['at']}"
            e["outcomes"] = {key: replay.trade(e, config, delay, stressed, True) for key, delay, stressed in SCENARIOS}
            rows.append(e)
        arms[arm] = rows
    changes = price_ordered(replay, [e for rows in arms.values() for e in rows], [source])
    trials = {}
    for arm, rows in arms.items():
        kept, rejected = select_events(rows)
        trials[arm] = summarize(rows, kept, rejected, funnel[arm], panel.daily)
    code = {p: checksum(HERE / p) for p in ("flow_study.py", "flow_replication.py", "flow_transfer_ticks.py",
            "market.py", "paper.py", "ticks.py", "quotes.py", "portfolio.py", "spot_flow.py", "session_value.py",
            "session_study.py", "score.py", "study.py")}
    spot = json.loads((REPORT / f"spot-{period}-inputs.json").read_text())[f"PAXGUSDT-{month}"]
    tape = REPORT / f"flow-gold-{period}-ordered.json.gz"
    compressed(tape, trials)
    arms_summary = {arm: {k: v for k, v in r.items() if k not in ("events", "selected_ids", "rejected")}
                    for arm, r in trials.items()}
    atomic_json(REPORT / f"flow-gold-{period}-ordered-summary.json",
                dict(scoring=[start, end], acquisition=month_bounds(month), code=code,
                     protocol_sha256=checksum(REPORT / "GOLD-REPLICATION.md"), spot=spot, exness=source,
                     minute_to_tick_state_changes=changes, receipt_sha256=checksum(tape), arms=arms_summary))
    for arm, r in trials.items():
        print(arm, r["completed"], r["wins"], r["profit_factor"], r["net_r"], r["scenarios"]["15_stress"]["net_r"])


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("period", choices=BLOCKS)
    run(p.parse_args().period)
