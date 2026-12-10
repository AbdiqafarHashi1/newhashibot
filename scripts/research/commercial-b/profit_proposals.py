"""Build one immutable ten-family proposal tape per fold from the registered market inputs."""
from itertools import groupby
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import pandas as pd

from acquire import HERE, ROOT, checksum, read_json
from generation3 import mechanisms as retest_streams
from inventory import inventory_streams
from panel import DAY, HOUR, FIVE, load_panel, read_archive, stamp
from spot_flow import flow_streams, spot_fields
from strategies import Offer
from subscriber import geometry, trade

sys.path.append(str(ROOT / "scripts/research/mission1"))
from crypto_prop_ten_coin import pullbacks

BLOCKS = {
    "discovery": ("2025-06-01", "2025-09-01", "first"),
    "december": ("2025-12-01", "2026-01-01", "later"),
    "winter": ("2026-01-01", "2026-03-01", "later"),
    "spring": ("2026-03-01", "2026-06-01", "adaptive"),
    "summer": ("2026-06-01", "2026-09-01", "adaptive"),
    "autumn": ("2026-09-01", "2026-11-01", "profit"),
}
RETEST = "peer_acceptance_retest_shallow"
C6 = {"BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "BNBUSDT", "DOGEUSDT", "ADAUSDT", "AVAXUSDT", "LINKUSDT", "LTCUSDT"}
SWINGS = {"BTCUSDT", "ETHUSDT", "SOLUSDT"}


def configurations():
    flows = read_json(HERE / "spot-flow-nominees.json")["qualified"]
    inventory = read_json(HERE / "inventory-nominees.json")["candidates"]
    retest = next(x["cfg"] for x in read_json(HERE / "nominees.json")["nominees"] if x["cfg"]["family"] == RETEST)
    specs = [*flows, *inventory, retest]
    for family, target, hours in (("c6_pullback", 1.35, 48), ("swing_pullback", 5., 768), ("swing_continuation", 3., 144)):
        specs.append(dict(family=family, width=1., target=target, hours=hours))
    return {c["family"]: c for c in specs}


def aggregate(rows, width):
    grouped = rows.groupby(rows.index // width * width)
    complete = grouped.size().eq(width // FIVE) & grouped["v"].count().eq(width // FIVE)
    values = grouped.agg(dict(o="first", h="max", l="min", c="last", v="sum", qv="sum"))
    return values.loc[complete].rename_axis("t").reset_index()


def native_bars(store, records, symbol, last):
    pieces = []
    for record in records:
        if record["kind"] != "klines" or record["symbol"] != symbol or record["status"] != "verified":
            continue
        if stamp(record["month"] + "-01") >= last:
            continue
        frame = read_archive(store, record).set_index("open_time")
        frame = frame[["open", "high", "low", "close", "volume", "quote_volume"]].copy()
        frame.columns = ["o", "h", "l", "c", "v", "qv"]
        if not np.isfinite(frame.to_numpy()).all() or (frame.v < 0).any():
            raise ValueError("Invalid native volume or price")
        frame = frame.loc[(frame.index < last) & (frame.v > 0) & (frame.qv > 0)]
        pieces.append(frame)
    frame = pd.concat(pieces).sort_index()
    if not frame.index.is_unique:
        raise ValueError("Duplicate native candle")
    return frame


def historical_offers(store, tape, records, first, last):
    frames, hours = {}, {}
    for symbol in sorted(C6.intersection(tape.symbols)):
        native = native_bars(store, records, symbol, last)
        hourly = aggregate(native, HOUR)
        hourly.t = hourly.t // 1000
        hours[symbol] = hourly.to_dict("records")
        if symbol in SWINGS:
            frames[symbol] = aggregate(native, 4 * HOUR).to_dict("records")
    source = Path(__file__).with_name("profit_swings.ts")
    command = ["node", "--import", "tsx", str(source)]
    completed = subprocess.run(command, cwd=ROOT, text=True, capture_output=True, check=True,
                               input=json.dumps(dict(first=first, last=last, frames=frames), allow_nan=False))
    for row in json.loads(completed.stdout):
        distance = row["side"] * (row["entry"] - row["stop"])
        rr = 5 if row["family"] == "swing_pullback" else 3
        if distance <= 0 or not np.isclose(row["entry"] + row["side"] * rr * distance, row["target"]):
            raise ValueError("Native swing geometry differs")
        at = row["at"]
        yield Offer(at, row["symbol"], row["side"], row["entry"], distance, 0, row["family"], "", at)
    btc = {x["t"] + 3600: x for x in hours["BTCUSDT"]}
    for symbol, rows in hours.items():
        for _, group in groupby(enumerate(rows), key=lambda k: k[1]["t"] - k[0] * 3600):
            continuous = [bar for _, bar in group]
            if len(continuous) < 200:
                continue
            by_time = {bar["t"] + 3600: bar for bar in continuous}
            for t, order in pullbacks(symbol, continuous, first // 1000, last // 1000):
                if symbol != "BTCUSDT" and (t not in btc or order.side * (btc[t]["c"] / btc[t]["o"] - 1) < -.02 - 1e-12):
                    continue
                entry = by_time[t]["c"]
                risk = order.side * (entry - order.stop)
                if risk > 0:
                    yield Offer(t * 1000, symbol, order.side, entry, risk, 0, "c6_pullback", "", t * 1000)


def proposal_tape(store, fold):
    start, end, block = BLOCKS[fold]
    manifest_name = f"{block}-inputs.json" if block in ("adaptive", "profit") else "spot-flow-inputs.json"
    src = read_json(HERE / manifest_name)
    if block in ("first", "later"):
        src = src[block]
    inventory_name = f"inventory-{block}-inputs.json"
    records = src["archives"]
    tape = load_panel(store, end, {**src, "archives": [r for r in records if r["kind"] != "spot"]})
    configs = configurations()
    raw = {**flow_streams(tape, spot_fields(store, tape, records)),
           **inventory_streams(store, tape, read_json(HERE / inventory_name), end)}
    raw.update({k: v for k, v in retest_streams(tape).items() if k[0] == RETEST})
    first, last = stamp(start) - 3 * HOUR, stamp(end) - 3 * HOUR
    offers = [e for (family, _), (_, proposals) in raw.items() if family in configs
              for e in proposals if first + DAY <= e.watch_at and e.at < last - DAY]
    offers.extend(historical_offers(store, tape, records, first + DAY, last - DAY))
    c, h, l = (tape.hours[k] for k in ("close", "high", "low"))
    location = (c - l) / (h - l)
    rows = []
    for e in offers:
        hour = e.at // HOUR * HOUR
        loc = location.at[hour, e.symbol]
        if not tape.observed.at[hour, e.symbol] or not np.isfinite(loc):
            continue
        cfg = configs[e.family]
        plan = geometry(e, cfg)
        if min(plan.target, plan.stop) <= 0:
            continue
        identity = f"{e.family}/{e.symbol}/{e.side}/{e.watch_at}"
        rows.append(dict(id=identity, family=e.family, symbol=e.symbol, side=e.side, watch_at=e.watch_at,
                         at=e.at, rank=float(loc if e.side == 1 else 1 - loc), price=plan.entry,
                         entry_min=max(min(plan.stop,plan.target),plan.entry-.35*plan.width),
                         entry_max=min(max(plan.stop,plan.target),plan.entry+.35*plan.width),
                         stop=plan.stop, target=plan.target, deadline=e.at+cfg["hours"]*HOUR,
                         arrivals={lag: trade(tape,e,cfg,lag,last) for lag in (0,5,15)}))
    rows.sort(key=lambda x: (x["at"], -x["rank"], x["symbol"], x["family"], -x["side"]))
    if len({r["id"] for r in rows}) != len(rows):
        raise ValueError("Duplicate proposal identity")
    return dict(fold=fold, start=start, end_exclusive=end, first=first, last=last, configs=configs,
                sources={n:checksum(HERE/n) for n in (manifest_name,inventory_name)}, rows=rows)
