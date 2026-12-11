"""Two-sleeve regime ablation and native scanner parity on the frozen historical entries."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import gzip
import json
import subprocess
from zipfile import ZipFile

import numpy as np
import pandas as pd

from acquire import ROOT, RESEARCH, checksum, materialize, read_json
from panel import HOUR, read_archive, stamp
from profit_first import bootstrap, offers, prepared
from run import write_gz
from signal_mode_inputs import REPORT, SOURCE, SYMBOLS, manifest
from signal_mode_study import PRIMARY, admit_rows, score
from spot_flow import COLS, restore_spot

FAMILIES = ["basis_shock", "spot_breadth"]
BENCHMARK = RESEARCH / "crypto-prop-ten-coin-20261208/receipt.json.gz"
ADAPTER = Path(__file__).with_name("signal_mode_flow_replay.ts")


def hourly_records():
    return [r for r in read_json(BENCHMARK)["inputs"] if r["symbol"] == "BTCUSDT" and r["kind"] == "klines" and
            "2026-03" <= r["month"] <= "2026-10" and "/1h/" in r["source"]]


def spot_records():
    return [r for r in read_json(SOURCE)["first"]["archives"] if r["kind"] == "spot" and r["month"] <= "2025-06"]


def restore(store):
    btc = hourly_records()
    spot = spot_records()
    if len(btc) != 8 or len(spot) != 20:
        raise ValueError("Unexpected supplemental inputs")
    def one(r):
        if r["kind"] == "spot":
            restore_spot(r["symbol"], r["month"], store, r)
        else:
            first = pd.Timestamp(r["month"] + "-01", tz="UTC")
            materialize(dict(start=first.isoformat(), end_exclusive=(first + pd.offsets.MonthBegin()).isoformat(),
                             sha256=r["sha256"], path=None, urls=[r["source"]], hash_unit="archive"), store, fetch=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(one, btc + spot))
    print(len(spot + btc), "verified objects;", sum((store / "objects" / r["sha256"]).stat().st_size for r in btc + spot), "bytes")


def node(stage, *args, data=None):
    run = subprocess.run(["node", "--import", "tsx", str(ADAPTER), stage, *map(str, args)], cwd=ROOT, check=True,
                         input=json.dumps(data) if data is not None else None, text=True, stdout=subprocess.PIPE)
    return json.loads(run.stdout)


def closed_hours(frame, width, count):
    groups = frame.groupby((frame.index // width + 1) * width)
    bars = groups.agg(dict(open="first", high="max", low="min", close="last", volume="sum",
                           quote_volume="sum", taker_buy_quote_volume="sum"))
    return bars.loc[groups.size().eq(count)].reset_index().values.tolist()


def parity(store):
    first, end = stamp("2025-06-02"), stamp("2025-07-01")
    records = manifest("discovery")["archives"]
    history = {}
    for symbol in SYMBOLS:
        pieces = [read_archive(store, r) for r in records if
                  r["symbol"] == symbol and r["kind"] == "klines" and r["month"] <= "2025-06"]
        perp = pd.concat(pieces).set_index("open_time")
        spot = []
        for r in spot_records():
            if r["symbol"] != symbol:
                continue
            path = store / "objects" / r["sha256"]
            if checksum(path) != r["sha256"]:
                raise ValueError("Spot source changed")
            with ZipFile(path) as z:
                d = pd.read_csv(z.open(r["url"].split("/")[-1][:-4] + ".csv"), header=None, names=COLS)
            d.time = d.time // (1000 if d.time.iloc[0] > 10**14 else 1) + HOUR
            if symbol == "1000PEPEUSDT":
                d[["open", "high", "low", "close"]] *= 1000
            spot.extend(d[["time", "open", "high", "low", "close", "volume", "quote", "buy_quote"]].values.tolist())
        quarters = read_json(store / "scanner" / "discovery" / (symbol + ".json.gz"))["15m"]
        history[symbol] = dict(perp=closed_hours(perp[perp.quote_volume > 0], HOUR, 12), spot=spot,
                               quarters=[b for b in quarters if first-HOUR <= b[0] < end])
    path = store / "flow-parity.json.gz"
    path.write_bytes(gzip.compress(json.dumps(dict(history=history, first=first-HOUR, end=end)).encode(), mtime=0))
    replay = node("parity", path)
    expected = { (r["family"], r["symbol"], r["side"], r["at"]): r for r in offers("discovery")["rows"]
                 if r["family"] in FAMILIES and first <= r["at"] < end and r["watch_at"] >= first-HOUR }
    seen = set()
    by_native_id = {}
    for p in replay.pop("proposals"):
        key = (p["family"], p["symbol"], 1 if p["direction"] == "LONG" else -1, p["confirmedAt"])
        r = expected.get(key)
        if key in seen or not r or not np.allclose([p["entry"], p["stop"], p["target"], p["low"], p["high"]],
               [r["price"], r["stop"], r["target"], r["entry_min"], r["entry_max"]], rtol=1e-10, atol=1e-12):
            raise ValueError(f"Entry parity failed: {key}")
        seen.add(key)
        by_native_id[p["id"]] = r["id"]
    if expected.keys() != seen:
        raise ValueError(f"Missing confirmations: {list(expected.keys() - seen)[:6]}")
    native = [by_native_id[i] for i in replay.pop("admissions")]
    modeled = admit_rows(list(expected.values()), {"static":dict(families=FAMILIES, route=False)})["static"]
    modeled_ids = {r["id"] for r in modeled}
    replay.update(admitted=len(native), matching=len(set(native) & modeled_ids),
                  only_scanner=sorted(set(native)-modeled_ids), only_model=sorted(modeled_ids-set(native)))
    return dict(first=first, end_exclusive=end, matched={f:sum(k[0] == f for k in seen) for f in FAMILIES}, scanner=replay,
                native_adapter=checksum(ADAPTER), input_manifests=[checksum(SOURCE)])


def routing(store):
    prices = {}
    for fold in ("discovery", "winter"):
        for row in read_json(store / "scanner" / fold / "BTCUSDT.json.gz")["4h"]:
            prices[int(row[0])] = row[4]
    for r in hourly_records():
        df = read_archive(store, {**r, "url": r["source"]}).set_index("open_time")
        for t, *_, close, vol, q, buy in closed_hours(df[df.quote_volume > 0], 4 * HOUR, 4):
            prices[int(t)] = close
    books = {}
    for label, folds in (("calibration", ("discovery", "december")), ("persistence", ("winter","spring","summer","autumn"))):
        merged, days = {"static": [], "routed": []}, []
        for f in folds:
            data = offers(f)
            days.extend(prepared(data))
            rows = [r for r in data["rows"] if r["family"] in FAMILIES]
            watches = [{k:r[k] for k in ("watch_at","id","family","side")} for r in rows]
            allowed = set(node("route", data=dict(prices=sorted(prices.items()), watches=watches)))
            for r in rows:
                r["aligned"] = r["id"] in allowed
            groups = {k:dict(families=FAMILIES, route=k=="routed") for k in merged}
            for k, admitted in admit_rows(rows, groups).items():
                merged[k].extend(admitted)
        arms = {k:score(rows, days) for k, rows in merged.items()}
        prior, routed = (arms[k][PRIMARY]["daily_exit_r"] for k in ("static", "routed"))
        delta = [routed[d] - prior[d] for d in days]
        for name, group in arms.items():
            for key, a in group.items():
                lag = key.split("m/")[0]
                by_day = Counter(r["day"] for r in merged[name] if "exit_day" in r["arrivals"][lag])
                a["days_with_four"] = sum(by_day[d] >= 4 for d in days)
                a["days_with_five"] = sum(by_day[d] >= 5 for d in days)
                a["days_without_actionable_close"] = sum(not by_day[d] for d in days)
                a["seven_day_mean_r_per_day_95"] = bootstrap([a["daily_exit_r"][d] for d in days])
                a.pop("daily_admissions")
                a.pop("daily_exit_r")
        books[label] = dict(arms=arms, change_r_per_day=sum(delta)/len(days), paired_seven_day_95=bootstrap(delta))
    return dict(books=books, protocol_sha256=checksum(REPORT/"ROUTING.md"), benchmark_source=checksum(BENCHMARK),
                spot_source=checksum(SOURCE), adapter_sha256=checksum(ROOT/"supabase/functions/_shared/vip-engine/signal_mode_flow.ts"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("restore", "verify"))
    parser.add_argument("--store", required=True, type=Path)
    args = parser.parse_args()
    if args.stage == "restore":
        restore(args.store)
    else:
        receipt = dict(parity=parity(args.store), **routing(args.store))
        write_gz(REPORT / "flow-verification.json.gz", receipt)
        print(receipt["parity"]["matched"], "change in R/day", receipt["books"]["persistence"]["change_r_per_day"])
