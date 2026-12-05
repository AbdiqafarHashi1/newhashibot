"""Replay the precommitted funding-only feasibility gate. No market-data access."""
from collections import defaultdict
from datetime import datetime, timezone
from decimal import Decimal
import gzip
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / "docs/research/mission1-qualification-b-20261202/data"
START, END, SLOT = 1746057600000, 1754006400000, 8 * 3600000
DAY = 3 * SLOT
SYMBOLS = ("BTCUSDT", "ETHUSDT", "SOLUSDT")
COSTS = {"base": 20, "stress": 32}


def read_rates(symbol):
    path = DATA / f"funding-{symbol}-rates-{START}-{END}.json.gz"
    raw = path.read_bytes()
    slots = {}
    for row in json.loads(gzip.decompress(raw)):
        timestamp = int(row["fundingTime"])
        slot = ((timestamp + SLOT // 2) // SLOT) * SLOT
        if not START <= timestamp < END or row["symbol"] != symbol or row["rateType"] != "Regular":
            raise ValueError("Unexpected source scope")
        if abs(slot - timestamp) > 10000 or slot in slots:
            raise ValueError("Unexpected funding schedule")
        slots[slot] = (timestamp, Decimal(row["fundingRate"]) * 10000)
    return slots, hashlib.sha256(raw).hexdigest()


def window(series, slots, decision, historical):
    observations = [series.get(slot) for slot in slots]
    if any(x is None for x in observations):
        return None
    if any((timestamp < decision) != historical for timestamp, _ in observations):
        raise ValueError("Funding timestamp crossed decision boundary")
    return sum(rate for _, rate in observations)


def run():
    sources = {symbol: read_rates(symbol) for symbol in SYMBOLS}
    receipts = []
    monthly = defaultdict(lambda: dict(evaluable_days=0, base_candidates=0, stress_candidates=0,
                                       base_inactive=0, stress_inactive=0))
    for decision in range(START + DAY, END - DAY, DAY):
        date = datetime.fromtimestamp(decision / 1000, timezone.utc).date().isoformat()
        histories = {s: window(series, range(decision-DAY, decision, SLOT), decision, True)
                     for s, (series, _) in sources.items()}
        if None in histories.values():
            receipts.append(dict(day=date, missing="history"))
            continue
        best = min(SYMBOLS, key=lambda s: (-histories[s], s))
        admitted = {cost: histories[best] > floor for cost, floor in COSTS.items()}
        realized = {s: window(series, range(decision+SLOT, decision+DAY+SLOT, SLOT), decision, False)
                    for s, (series, _) in sources.items()}
        if None in realized.values():
            receipts.append(dict(day=date, missing="outcome", selected=best, admitted=admitted))
            continue
        m = monthly[date[:7]]
        m["evaluable_days"] += 1
        for label in COSTS:
            m[label + ("_candidates" if admitted[label] else "_inactive")] += 1
        receipts.append(dict(day=date, best_prior_symbol=best, prior_bps=histories,
                             next_funding_bps=realized, admitted=admitted,
                             after_cost_component_bps={
                                 k: realized[best]-floor if admitted[k] else None for k, floor in COSTS.items()
                             }))
    values = [v for r in receipts if "next_funding_bps" in r for v in r["next_funding_bps"].values()]
    return dict(input_sha256={s: h for s, (_, h) in sources.items()}, monthly=monthly, asset_days=len(values),
                max_realized_funding_bps=max(values), min_realized_funding_bps=min(values),
                hindsight_floor_exceedances={k: sum(v > c for v in values) for k,c in COSTS.items()},
                receipts=receipts)


if __name__ == "__main__":
    print(json.dumps(run(), indent=2, default=str))
