"""Read existing source manifests without opening price files. Verify or restore one eligible object."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import tarfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[3]
RESEARCH = ROOT / "docs/research"
POLICY = RESEARCH / "mission1-20261202/qualification-b-protocol.json"
sys.path.insert(0, str(ROOT / "scripts/research/mission1"))
from qualification_b_screen import reject_holdout


def read_json(path):
    with (gzip.open(path, "rt") if path.suffix == ".gz" else path.open()) as file:
        return json.load(file)


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).isoformat(timespec="seconds")


def millis(stamp):
    moment = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    if moment.utcoffset() != timedelta(0):
        raise ValueError("An explicit UTC timestamp is required")
    return int(moment.timestamp() * 1000)


def development_only(start, end):
    a, b = millis(start), millis(end)
    if b <= a:
        raise ValueError("Empty or reversed interval")
    reject_holdout(a, b, read_json(POLICY))


def month_bounds(month):
    start = datetime.fromisoformat(month + "-01").replace(tzinfo=timezone.utc)
    end = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
    return start.isoformat(), end.isoformat()


def checksum(path, *, unpack=False):
    with (gzip.open(path, "rb") if unpack else path.open("rb")) as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


@contextmanager
def locked(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as file:
        tmp = Path(file.name)
        try:
            json.dump(value, file, sort_keys=True, allow_nan=False)
            file.write("\n")
            file.flush()
            os.fsync(file.fileno())
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
    os.replace(tmp, path)


def records():
    def record(venue, symbol, kind, timeframe, bounds, digest, unit, source, evidence, path=None, rows=None):
        start, end = bounds
        try:
            development_only(start, end)
            usage = "previously_used"
        except ValueError as exc:
            if str(exc) != "HOLDOUT_EMBARGO":
                raise
            usage = "embargo_overlap_do_not_restore"
        crypto = venue != "Exness Raw Spread"
        return dict(venue=venue, instrument=symbol, market="USDT perpetual" if crypto else "OTC CFD",
                    funding="observations" if "funding" in kind.lower() else "separate series" if crypto else "swap history unavailable",
                    spread="observed" if "bid/ask" in kind else "unavailable",
                    session="24/7 UTC" if crypto else "Exness symbol session, New York DST, confirm holidays",
                    gaps="see original source manifest; raw execution continuity requires verification",
                    data_type=kind, timeframe=timeframe, start=start, end_exclusive=end, sha256=digest,
                    hash_unit=unit, urls=source, path=path, rows=rows, usage=usage, evidence=str(evidence.relative_to(ROOT)))

    qb = RESEARCH / "mission1-qualification-b-20261202/data"
    for manifest in sorted(qb.glob("*.manifest.json")):
        row = read_json(manifest)
        yield record("Binance", row["symbol"], row["kind"], row["timeframe"],
                     (iso(row["start_ms"]), iso(row["end_exclusive_ms"])), row["rows_sha256"], "gunzipped rows",
                     row["source_urls"], manifest, row["path"], row["rows"])
    fx = RESEARCH / "mission1-forex-20261203/data"
    for manifest in sorted(fx.glob("*.manifest.json")):
        row = read_json(manifest)
        path = str(manifest.relative_to(ROOT)).replace(".manifest.json", ".json.gz")
        yield record("Exness Raw Spread", row["symbol"], "bid/ask OHLC with observed quote counts", "5m",
                     month_bounds(row["month"]), row["rowsSha256"], "gunzipped rows", [row["sourceUrl"]],
                     manifest, path, row["rows"])
        yield record("Exness Raw Spread", row["symbol"], "bid/ask ticks", "tick", month_bounds(row["month"]),
                     row["archiveSha256"], "archive", [row["sourceUrl"]], manifest, rows=row["ticks"])
    prop = RESEARCH / "crypto-prop-ten-coin-20261208/receipt.json.gz"
    for row in read_json(prop)["inputs"]:
        url, kind = row["source"], row["kind"]
        # Some mark hours were recovered from individual daily archives.
        if "/daily/" in url:
            date = datetime.fromisoformat(row["supplement_date"]).replace(tzinfo=timezone.utc)
            bounds = date.isoformat(), (date + timedelta(days=1)).isoformat()
        else:
            bounds = month_bounds(row["month"])
        yield record("Binance", row["symbol"], kind, "settlement" if "funding" in kind.lower() else "1h",
                     bounds, row["sha256"], "archive", [url], prop, rows=row.get("rows"))
    vip = RESEARCH / "crypto-vip-native-5m/manifest.json.gz"
    for row in read_json(vip)["files"]:
        yield record("Binance", row["file"].split("-")[0], "klines", "5m",
                     (iso(row["first"]), iso(row["last"] + 300000)), row["sha256"], "archive",
                     [row["url"]], vip, rows=row["rows"])
    dated = RESEARCH / "commercial-foundation/dated-universe.json"
    if dated.is_file():
        for row in read_json(dated)["constituents"]:
            if row["disposition"] == "observed" and row["source"].startswith("https://"):
                yield record("Binance", row["symbol"], "klines", "1h",
                             ("2025-05-31T00:00:00Z", "2025-06-01T00:00:00Z"), row["sha256"],
                             "archive", [row["source"]], dated, rows=24)
    index = RESEARCH / "personal-edge-20261127/data-index.json"
    bundle = "docs/research/personal-edge-20261127/crypto-source-data.tar.gz"
    for row in read_json(index)["manifests"]:
        item = record("Binance", row["symbol"], row["kind"], row["timeframe"],
                      (iso(row["start_ms"]), iso(row["end_exclusive_ms"])), row["rows_sha256"],
                      "gunzipped rows", row["source_urls"], index, rows=row["rows"])
        yield dict(item, bundle=bundle, member=Path(row["path"]).name)
    quotes = RESEARCH / "personal-crypto-cost-calibration-20261205/quotes.json"
    for key, row in read_json(quotes)["book_samples"].items():
        venue, day, symbol = key.split("/")
        start = datetime.fromisoformat(day).replace(tzinfo=timezone.utc)
        url = "https://datasets.tardis.dev/v1/" + venue + "/quotes/" + day.replace("-", "/") + "/" + symbol + ".csv.gz"
        yield record("Binance" if venue == "binance-futures" else "Bybit", symbol, "bid/ask BBO via Tardis",
                     "quote update", (start.isoformat(), (start + timedelta(days=1)).isoformat()),
                     row["sha256"], "archive", [url], quotes)
    september = RESEARCH / "gold-context-september-20261127/summary.json"
    series = [r for r in read_json(september)["source_manifests"] if r["month"] == "2026-09"]
    for row in series:
        yield record("Exness Raw Spread", "XAUUSD", "bid/ask ticks", "tick", month_bounds(row["month"]),
                     row["archiveSha256"], "archive", [row["sourceUrl"]], september, rows=row["ticks"])
    gold = RESEARCH / "edge-evidence-20261127/native-gold-summary.json"
    row = read_json(gold)["source_manifest"]
    yield record("Exness Raw Spread", "XAUUSD", "bid/ask ticks", "tick", month_bounds(row["month"]),
                 row["archiveSha256"], "archive", [row["sourceUrl"]], gold, rows=row["ticks"])


def market_scope(row):
    if row.get("venue") == "Exness Raw Spread":
        return "gold" if row["instrument"] == "XAUUSD" else "fx"
    return "crypto"


def claim_usage(store, market, start, end, purpose, owner):
    """Serialize development and reservations across worktrees. Only records declarations."""
    development_only(start, end)
    if market not in {"crypto", "fx", "gold", "all"} or purpose not in {"development", "reserve"} or not owner:
        raise ValueError("Unknown dataset usage scope, purpose or owner")
    entry = dict(market=market, start=iso(millis(start)), end=iso(millis(end)), purpose=purpose, owner=owner)
    def overlaps(scope, a, b):
        return ((scope == market or "all" in (scope, market)) and
                millis(start) < millis(b) and millis(end) > millis(a))
    if purpose == "reserve" and any(overlaps(market_scope(r), r["start"], r["end_exclusive"]) for r in records()):
        raise ValueError("Existing source usage overlaps the proposed reservation")
    path = store / "dataset-usage.json"
    with locked(store / "locks/dataset-usage"):
        entries = read_json(path) if path.exists() else []
        if entry in entries:
            return
        for prior in entries:
            if "reserve" in (prior["purpose"], purpose) and overlaps(prior["market"], prior["start"], prior["end"]):
                raise ValueError("A dataset usage or reservation already overlaps this request")
        atomic_json(path, entries + [entry])


def materialize(row, cache, fetch=False):
    """A content-addressed cache shared by worktrees on the same filesystem."""
    development_only(row["start"], row["end_exclusive"])
    digest = row["sha256"]
    claim_usage(cache, market_scope(row), row["start"], row["end_exclusive"], "development", digest)
    if row["path"]:
        path = ROOT / row["path"]
        if checksum(path, unpack=row["hash_unit"] == "gunzipped rows") != digest:
            raise ValueError(f"Retained source checksum mismatch: {path}")
        return path
    path = cache / "objects" / (digest + (".json.gz" if row.get("bundle") else ""))
    with locked(cache / "locks" / digest):
        if path.is_file() and checksum(path, unpack=bool(row.get("bundle"))) == digest:
            return path
        if not fetch and not row.get("bundle"):
            raise FileNotFoundError(f"Missing verified archive {digest}. Supply --fetch to restore this object.")
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
            tmp = Path(file.name)
        try:
            if row.get("bundle"):
                with tarfile.open(ROOT / row["bundle"]) as archive:
                    member = archive.getmember(row["member"])
                    if not member.isfile():
                        raise ValueError("Invalid retained source member")
                    with archive.extractfile(member) as response, tmp.open("wb") as output:
                        shutil.copyfileobj(response, output)
            else:
                with urlopen(row["urls"][0], timeout=60) as response, tmp.open("wb") as output:
                    shutil.copyfileobj(response, output)
            if checksum(tmp, unpack=bool(row.get("bundle"))) != digest:
                raise ValueError("Downloaded archive differs from the pinned original")
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sha256")
    parser.add_argument("--claim", choices=["development","reserve"])
    parser.add_argument("--market", choices=["crypto","fx","gold","all"])
    parser.add_argument("--start")
    parser.add_argument("--end")
    parser.add_argument("--owner")
    parser.add_argument("--verify-retained", action="store_true")
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--cache", type=Path, default=ROOT / ".tmp/commercial-research")
    args = parser.parse_args()
    if args.claim:
        if not all((args.market, args.start, args.end, args.owner)):
            parser.error("--claim needs --market, --start, --end and --owner")
        claim_usage(args.cache, args.market, args.start, args.end, args.claim, args.owner)
        print(args.cache / "dataset-usage.json")
        return
    rows = list(records())
    if args.sha256:
        matches = [r for r in rows if r["sha256"] == args.sha256]
        if not matches:
            parser.error("Unknown archive hash")
        print(materialize(matches[0], args.cache, args.fetch))
    elif args.fetch:
        parser.error("--fetch needs one pinned --sha256")
    elif args.verify_retained:
        local = [r for r in rows if r["path"] or r.get("bundle")]
        for row in local:
            materialize(row, args.cache)
        print(f"Verified {len(local)} local row files against their source manifests")
    else:
        for row in rows:
            print(json.dumps(row, sort_keys=True))


if __name__ == "__main__":
    main()
