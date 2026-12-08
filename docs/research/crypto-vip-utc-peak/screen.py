"""Reproduce with Python 3.11+ from repository root. No external calls."""
import datetime as dt
import gzip
import hashlib
import json
from pathlib import Path
import tarfile

ROOT = Path(__file__).resolve().parents[3]
RESEARCH = ROOT / "docs/research"
MS = 60_000
SYMBOLS = ("BTCUSDT", "ETHUSDT")
PERIODS = (
    ("2025-05-01", "2025-08-01", False),
    ("2026-11-01", "2026-11-27", True),
)


def date_ms(day):
    return int(dt.datetime.combine(day, dt.time(), dt.timezone.utc).timestamp() * 1000)


def load(symbol, november, source, hashes):
    def read(pattern):
        if november:
            names = [name for name in source.getnames() if name.startswith(pattern)
                     and name.endswith(".json.gz")]
            name, = names
            packed = source.extractfile(name).read()
        else:
            path, = (RESEARCH / "mission1-qualification-b-20261202/data").glob(
                pattern + "*.json.gz")
            packed = path.read_bytes()
            name = str(path.relative_to(ROOT))
        raw = gzip.decompress(packed)
        hashes[name] = hashlib.sha256(raw).hexdigest()
        return json.loads(raw)

    rows = read(f"klines-{symbol}-15m-")
    candles = dict((int(row[0]), float(row[1])) for row in rows)
    times = sorted(candles)
    if len(candles) != len(rows) or any(b - a != 15 * MS for a, b in zip(times, times[1:])):
        raise ValueError(f"Duplicate or incomplete candles for {symbol}")
    funding = [tuple((int(row["fundingTime"]), float(row["fundingRate"]),
                      float(row["markPrice"]))) for row in read(f"funding-{symbol}-rates-")]
    return candles, funding


def performance(values):
    gains = sum(x for x in values if x > 0)
    losses = -sum(x for x in values if x < 0)
    return {"baskets_or_trades": len(values), "wins": sum(x > 0 for x in values),
            "mean_bps": round(sum(values) / len(values), 4),
            "pf": round(gains / losses, 5) if losses else None}


def run():
    trades, hashes = [], {}
    with tarfile.open(RESEARCH / "personal-edge-20261127/crypto-source-data.tar.gz") as source:
        for start_s, end_s, nov in PERIODS:
            start, end = map(dt.date.fromisoformat, (start_s, end_s))
            inputs = {sym: load(sym, nov, source, hashes) for sym in SYMBOLS}
            for offset in range((end - start).days):
                day = start + dt.timedelta(days=offset)
                for hour in (14, 15):
                    for delay in (0, 15):
                        begin = date_ms(day) + (hour * 60 + delay) * MS
                        exit_time = date_ms(day) + (hour + 1) * 60 * MS
                        for sym, (candles, funding) in inputs.items():
                            entry, ex = candles[begin], candles[exit_time]
                            funding_bps = -sum(
                                (max(0, rate) if abs(t - exit_time) <= 5000 else rate)
                                * mark / entry * 10_000
                                for t, rate, mark in funding
                                if begin < t <= exit_time + 5000
                            )
                            gross = (ex / entry - 1) * 10_000
                            trades.append((str(day), hour, delay, sym, gross + funding_bps,
                                           1 + ex / entry))

    summary = {}
    for hour in (14, 15):
        for delay in (0, 15):
            arm = [t for t in trades if t[1:3] == (hour, delay)]
            for cost in (8, 15):
                for month in ("all", "2025-05", "2025-06", "2025-07", "2026-11"):
                    paired = {}
                    for day, _, _, sym, gross, turnover in arm:
                        if month == "all" or day.startswith(month):
                            paired.setdefault(day, {})[sym] = gross - cost * turnover
                    assert all(tuple(v) == SYMBOLS for v in paired.values())
                    summary[f"{hour}h {delay}m {cost}bps {month}"] = {
                        "basket": performance([sum(v.values()) / 2 for v in paired.values()]),
                        **{sym: performance([v[sym] for v in paired.values()]) for sym in SYMBOLS},
                    }
    return {"input_sha256_uncompressed": hashes, "summary": summary}


if __name__ == "__main__":
    print(json.dumps(run(), sort_keys=True, separators=(",", ":"), allow_nan=False))
