"""Independently recompute saved delayed net outcomes and confirm input and decision fingerprints."""
import argparse
from collections import Counter
import gzip
import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HERE = ROOT / "docs/research/commercial-B-20261209"


def load(name):
    path=HERE/name
    return json.loads(gzip.decompress(path.read_bytes()) if path.suffix==".gz" else path.read_bytes())


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()


def exact(value,expected,label):
    if value != expected:
        raise ValueError(f"{label}: {value} differs from {expected}")


def verify_stats(rows, metrics, bps):
    values=[r["gross_r"]-r["funding_r"]-bps/10_000*r["side_notional_r"] for r in rows if "gross_r" in r]
    gains=sum(v for v in values if v>0)
    losses=-sum(v for v in values if v<0)
    expected=dict(completed=len(values),wins=sum(v>0 for v in values),losses=sum(v<0 for v in values),
                  breakeven=sum(v==0 for v in values),net_r=sum(values),profit_factor=gains/losses if losses else None,
                  expectancy_r=sum(values)/len(values) if values else 0,win_rate=sum(v>0 for v in values)/len(values) if values else None)
    for k,v in expected.items():
        if v is None:
            exact(metrics[k],v,k)
        elif not math.isclose(v,metrics[k],rel_tol=1e-10,abs_tol=1e-10):
            raise ValueError(f"{k}: {metrics[k]} differs from {v}")


def verify_book(book):
    result,ledger=book["result"],book["ledger"]
    exact(result["transport_delivered"],None,"archival delivery")
    exact(len(ledger),result["publishable"],"admissions")
    exact(len({e["signal_id"] for e in ledger}),len(ledger),"unique opportunities")
    byday=Counter(e["day"] for e in ledger)
    exact({k:v for k,v in result["daily"].items() if v},dict(byday),"daily admissions")
    exact(result["modeled_per_nairobi_day"],len(ledger)/len(result["daily"]),"calendar rate")
    for lag,arm in result["arms"].items():
        rows=[e["arrivals"][lag] for e in ledger]
        exact(dict(Counter(r["status"] for r in rows)),arm["status_counts"],"execution statuses")
        for cost,metrics in arm["costs"].items():
            verify_stats(rows,metrics,int(cost))


def verify(store=None):
    generations=[f"g{i}-discovery.json.gz" for i in range(1,7)]
    seen=set()
    for name in [*generations,"spot-flow-discovery.json.gz","inventory-discovery.json.gz"]:
        book=load(name)
        for source,digest in book["context"]["data"].items():
            exact(sha(HERE/source),digest,source)
        for row in book["rows"]:
            if row["trial"] in seen:
                raise ValueError(f"Duplicate discovery identity {row['trial']}")
            seen.add(row["trial"])
    names=load("nominees.json")
    for name,digest in names["inputs"].items():
        exact(sha(HERE/name),digest,name)
    pins=[("transfer-lock.json","selection.json.gz","selection_sha256"),
          ("transfer-lock.json","nominees.json","nominees_sha256"),
          ("spot-flow-nominees.json","spot-flow-discovery.json.gz","discovery_sha256"),
          ("spot-flow-transfer-lock.json","spot-flow-selection.json.gz","selection_sha256"),
          ("inventory-nominees.json","inventory-discovery.json.gz","discovery_sha256"),
          ("inventory-transfer-lock.json","inventory-selection.json.gz","selection_sha256"),
          ("adaptive-lock.json","adaptive-history.json.gz","history_sha256"),
          ("adaptive-lock.json","adaptive-selection.json.gz","selection_sha256")]
    for lock,child,key in pins:
        exact(load(lock)[key],sha(HERE/child),child)
    books=0
    for name in [*(f"{fold}-chosen.json.gz" for fold in ("discovery","selection","transfer")),
                 *(f"{prefix}-{fold}.json.gz" for prefix in ("spot-flow","inventory") for fold in ("selection","transfer"))]:
        data=load(name)
        for book in data if isinstance(data,list) else [data]:
            verify_book(book)
            books+=1
    shared=load("overlay.json.gz")["folds"]
    for book in shared.values():
        verify_book(book)
        books+=1
    for fold in ("selection","internal","spring","summer"):
        sample=load(f"adaptive-{fold}.json.gz")
        for e in sample["trace"]:
            if e["trained_through"]>e["at"]-2*86_400_000:
                raise ValueError("Future adaptive label exposed")
        for book in sample["policies"].values():
            verify_book(book)
            books+=1
        if fold in ("selection","internal"):
            static=sample["policies"]["static"]
            old=shared["selection" if fold=="selection" else "transfer"]
            exact([x["signal_id"] for x in static["ledger"]],[x["signal_id"] for x in old["ledger"]],"matched static IDs")
            exact(static["result"]["net_r"],old["result"]["net_r"],"matched static net R")
    pairbook=load("pairs-discovery.json.gz")
    for family in ("convergence","continuation"):
        book=pairbook[family]
        exact(sum(book["daily"].values()),len(book["ledger"]),family)
        for lag,arm in book["arrivals"].items():
            rows=[e["arrivals"][lag] for e in book["ledger"]]
            exact(arm["statuses"],dict(Counter(r["status"] for r in rows)),family)
            for cost,stats in arm["costs"].items():
                verify_stats(rows,stats,int(cost))
    quotes=load("quote-audit.json.gz")
    exact(quotes["inputs_sha256"],sha(HERE/"quote-inputs.json"),"quote inputs")
    carry=load("carry-capacity.json")
    for fold in carry["folds"].values():
        for arm in fold["arms"].values():
            exact(len(arm["ledger"]),sum(arm["daily"].values()),"cash-and-carry daily admissions")
    sweeps=load("sweep-quotes.json.gz")
    for name,digest in sweeps["inputs"].items():
        exact(sha(HERE/name),digest,name)
    events={e["signal_id"]:e for sample in sweeps["contract_days"] for e in sample["events"]}
    for name,book in sweeps["strategies"].items():
        matched=[events[id] for id in book["ids"]]
        exact(len({e["signal_id"] for e in matched}),len(matched),name)
        for lag,arm in book["arms"].items():
            rows=[e["arrivals"][lag] for e in matched]
            exact(dict(Counter(r["status"] for r in rows)),arm["statuses"],name)
            for fee,summary in arm["costs"].items():
                values=[{"gross_r":r["net_r"][fee],"funding_r":0,"side_notional_r":0} for r in rows if "net_r" in r]
                verify_stats(values,summary,0)
            for e,r in zip(matched,rows):
                if "net_r" in r:
                    cost=.001*(r["entry"]+r["exit"])/abs(e["price"]-e["stop"])
                    if not math.isclose(r["net_r"]["5"]-r["net_r"]["15"],cost,abs_tol=1e-10):
                        raise ValueError("Displayed quote stress cost mismatch")
    if store:
        spot=load("spot-flow-inputs.json")
        objects=[*load("inputs.json")["archives"],*load("premium-inputs.json"),*spot["first"]["archives"],
                 *spot["later"]["archives"],*load("inventory-first-inputs.json"),*load("inventory-later-inputs.json"),
                 *load("adaptive-inputs.json")["archives"],*load("inventory-adaptive-inputs.json")]
        hashes={r["sha256"] for r in objects if r["status"]=="verified"}
        for digest in hashes:
            exact(sha(store/"objects"/digest),digest,"source object")
        microstructure=0
        for folder,filename in [("quote-audit","quote-inputs.json"),("sweep-trades","sweep-inputs.json")]:
            for r in load(filename):
                if r["status"]=="verified":
                    exact(sha(store/folder/f"{r['date']}-{r['symbol']}.csv.gz"),r["sha256"],r["url"])
                    microstructure+=1
        print(f"Verified {len(hashes)} distinct exchange archive objects and {microstructure} quote/trade-day files.")
    print(f"Verified {len(seen)} trial identities, {books} single-leg books and both pair ledgers at all six delay/cost settings.")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store",type=Path)
    verify(parser.parse_args().store)
