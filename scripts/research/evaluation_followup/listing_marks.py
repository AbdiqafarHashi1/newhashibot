"""Complete the pending launch trades with independent, exchange-signed daily marks."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re

from dated_contracts import DAY, frame
from listing_study import btc_control, execute
from standalone_data import OUTPUT, STORE, bars, manifest
from standalone import score
from evaluation_replay import identity, market, packed, read_json
from data import atomic_json, development_only, materialize
from position_data import request


def daily(symbol, t):
    day = datetime.fromtimestamp(t//DAY*DAY, timezone.utc)
    start, end = day.isoformat(), (day+timedelta(days=1)).isoformat()
    development_only(start,end)
    name = f"{symbol}-1h-{day:%Y-%m-%d}.zip"
    url = f"https://data.binance.vision/data/futures/um/daily/markPriceKlines/{symbol}/1h/{name}"
    digest, filename = request(url+".CHECKSUM").decode().split()
    if filename.lstrip("*")!=name or not re.fullmatch("[0-9a-f]{64}",digest):
        raise ValueError("Invalid daily exchange mark digest")
    obj = dict(instrument=symbol, kind="markPriceKlines", step="1h", venue="Binance", data_type="markPriceKlines",
               start=start, end_exclusive=end, path=None, hash_unit="archive", sha256=digest, urls=[url])
    materialize(obj,STORE,fetch=True)
    return obj


def resolve(window="internal"):
    receipt = OUTPUT/f"listings-{window}.json.gz"
    case = read_json(receipt)
    manifest_path = OUTPUT/f"listings-{window}-inputs.json.gz"
    sources = read_json(manifest_path)["objects"]
    supplement = OUTPUT/f"listings-{window}-daily-marks.json"
    existing = read_json(supplement) if supplement.exists() else {}
    recovered = {}
    tape,_,archive_id = market(window)
    btc = bars(manifest(window),"BTCUSDT").to_dict("index")
    for family, costs in case["cells"].items():
        recovered[family] = {}
        for cost,cell in costs.items():
            extra = []
            for old in cell["unresolved"]:
                s = old["symbol"]
                data = {}
                for kind in ("klines","fundingRate","markPriceKlines"):
                    rows = {}
                    for o in sources:
                        if o["instrument"]==s and o["kind"]==kind and o["status"]=="observed":
                            rows.update(frame(o).to_dict("index"))
                    data[kind] = rows
                trade = old
                while trade.get("unresolved") == "missing-funding-mark":
                    at = trade["checked_at"]
                    key = f"{s}/{at//DAY*DAY}"
                    if key not in existing:
                        existing[key] = daily(s,at)
                    marks = frame(existing[key]).to_dict("index")
                    if at not in marks:
                        break
                    for t,row in marks.items():
                        if t in data["markPriceKlines"] and row!=data["markPriceKlines"][t]:
                            raise ValueError("Daily mark conflicts with monthly exchange mark")
                        data["markPriceKlines"].setdefault(t,row)
                    trade = execute(case["cases"][s]["events"][family],s,data["klines"],data["fundingRate"],
                                    data["markPriceKlines"],case["end"],cost=="adverse")
                if "unresolved" in trade:
                    raise ValueError(f"Still unresolved: {s}/{cost} {trade['unresolved']}")
                trade["matched_btc_cash"] = btc_control(trade,btc,tape,cost=="adverse")
                extra.append(trade)
            trades = cell["trades"] + extra
            recovered[family][cost] = dict(additional_trades=extra,score=score(trades),
                                           matched_btc_cash=sum(t["matched_btc_cash"] for t in trades))
    if not supplement.exists():
        atomic_json(supplement,existing)
    ident = identity([Path(__file__),Path(__file__).with_name("listing_study.py"),receipt,manifest_path,supplement])
    ident["archive_inputs"] = archive_id
    packed(OUTPUT/f"listings-{window}-completed.json.gz",dict(identity=ident,reconciled=recovered))
    for f,v in recovered.items():
        print(f,[(c,len(k["additional_trades"]),round(k["score"]["net_r"],2)) for c,k in v.items()])


if __name__ == "__main__":
    resolve()
