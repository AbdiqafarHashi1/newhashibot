"""Rank an as-of contract roster by completed UTC-day USDT turnover. Input JSON or a verified three-contract pilot."""
import argparse
from datetime import datetime, timedelta, timezone
import json
from math import isfinite
from pathlib import Path

from data import ROOT, claim_usage, materialize, millis, read_json, records

DAY = 86_400_000


def rank(as_of, roster, observations, count):
    """Rows carry both effective and first-known times. The caller supplies the complete contemporaneous roster."""
    if as_of % DAY or not isinstance(count, int) or count < 1:
        raise ValueError("Require a UTC midnight and a positive universe count")
    states = {}
    for event in roster:
        if event["known_at"] > as_of or event["effective_at"] > as_of:
            continue
        if event["status"] not in {"listed", "delisted"}:
            raise ValueError("Unknown listing state")
        states.setdefault(event["symbol"], []).append(event)
    active = set()
    for symbol, events in states.items():
        events.sort(key=lambda e: (e["effective_at"], e["known_at"]))
        last = events[-1]
        if any(e["status"] != last["status"] for e in events if
               (e["effective_at"], e["known_at"]) == (last["effective_at"], last["known_at"])):
            raise ValueError("Ambiguous membership")
        if last["status"] == "listed":
            active.add(symbol)
    volumes = {}
    for bar in observations:
        symbol = bar["symbol"]
        if symbol not in active or bar["open"] != as_of - DAY or bar["end"] != as_of or bar["known_at"] > as_of:
            continue
        value = bar["quote_volume_usdt"]
        if symbol in volumes or isinstance(value, bool) or not isfinite(value) or value < 0:
            raise ValueError("Invalid prior-day turnover")
        volumes[symbol] = value
    missing = sorted(active - volumes.keys())
    ordered = sorted(volumes, key=lambda s: (-volumes[s], s))
    return dict(eligible=len(active), missing=missing, complete=bool(active) and not missing,
                selected=ordered[:count] if active and not missing else [], observed_turnover_usdt=volumes)


def pilot(as_of, cache):
    inputs, roster, quotes = {}, [], []
    for row in records():
        if not row["evidence"].startswith("docs/research/mission1-qualification-b-") or row["timeframe"] != "15m":
            continue
        start, end = millis(row["start"]), millis(row["end_exclusive"])
        if not start <= as_of - DAY < as_of <= end:
            raise ValueError("Pilot requires a complete previous day on the May–July 2025 tape")
        source = materialize(row, cache)
        bars = [b for b in read_json(source) if as_of - DAY <= b[0] < as_of]
        if [b[0] for b in bars] != list(range(as_of - DAY, as_of, 900_000)):
            raise ValueError("Incomplete prior UTC day")
        symbol = row["instrument"]
        roster.append(dict(symbol=symbol, known_at=start, effective_at=start, status="listed"))
        quotes.append(dict(symbol=symbol, open=as_of-DAY, end=as_of, known_at=as_of,
                           quote_volume_usdt=sum(float(b[7]) for b in bars)))
        inputs[symbol] = row["sha256"]
    return roster, quotes, inputs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--as-of", required=True, help="UTC midnight, e.g. 2025-06-01T00:00:00Z")
    parser.add_argument("--panel", type=Path, help="Bounded point-in-time roster and prior-day turnover snapshot")
    parser.add_argument("--cache", type=Path, default=ROOT / ".tmp/commercial-research")
    parser.add_argument("--count", type=int, default=25)
    args = parser.parse_args()
    at = millis(args.as_of)
    start = datetime.fromtimestamp((at - DAY) / 1000, timezone.utc)
    claim_usage(args.cache, "crypto", start.isoformat(), (start + timedelta(days=1)).isoformat(),
                "development", "as-of-universe")
    if args.panel:
        panel = read_json(args.panel)
        if panel["as_of"] != args.as_of or not panel.get("roster_source") or not panel.get("turnover_source"):
            raise ValueError("Panel requires matching date and provenance")
        scope = panel["scope"]
        roster, quotes = panel["membership"], panel["turnover"]
        inputs = [panel["roster_source"], panel["turnover_source"]]
    else:
        scope = "Frozen BTC/ETH/SOL research panel, no exchange-wide membership claim"
        roster, quotes, inputs = pilot(at, args.cache)
    print(json.dumps(dict(as_of=args.as_of, scope=scope, sources=inputs, **rank(at, roster, quotes, args.count)), indent=2))


if __name__ == "__main__":
    main()
