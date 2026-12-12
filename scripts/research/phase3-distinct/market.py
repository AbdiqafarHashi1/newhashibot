"""Pinned, observed broker data and causal feature builders for the frozen study."""
from __future__ import annotations

from collections import Counter, deque
from datetime import datetime, time
import hashlib
import json
from pathlib import Path
import zipfile
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[3]
REPORT = ROOT / "docs/research/phase3-distinct-20261212"
SYMBOLS = ("AUDUSD", "EURUSD", "GBPUSD", "USDCAD", "USDJPY", "XAUUSD")
FX = SYMBOLS[:-1]
MONTHS = tuple(f"2025-{m:02d}" for m in range(1, 9))
ZIP_SHA = "61d3032eeb913f314b8be6c64eacfa5ee56f6d4cc557cf7bb8c383301be45e3f"
MINUTE = 60_000
STEP = 5 * MINUTE
SESSIONS = {"LONDON": ("Europe/London", 8 * 60, 16 * 60 + 30),
            "NEW_YORK": ("America/New_York", 8 * 60 + 30, 16 * 60)}


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def stamp(value: str) -> int:
    return int(pd.Timestamp(value, tz="UTC").timestamp() * 1000)


def restore(archive: Path, target: Path) -> dict:
    if digest(archive) != ZIP_SHA:
        raise ValueError("RESTORED_ARTIFACT_HASH_MISMATCH")
    target.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive) as package:
        names = set(package.namelist())
        for symbol in SYMBOLS:
            for month in MONTHS:
                stem = f"{symbol}-5m-{month}"
                for suffix in (".json", ".manifest.json"):
                    member = stem + suffix
                    if member not in names:
                        raise ValueError("RESTORED_NATIVE_MEMBER_MISSING:" + member)
                    payload = package.read(member)
                    path = target / member
                    if path.exists() and path.read_bytes() != payload:
                        raise ValueError("EXISTING_NATIVE_MEMBER_DIFFERS:" + member)
                    path.write_bytes(payload)
    return {"artifactId": 16601198377, "runId": 48938064184,
            "zipSha256": ZIP_SHA, "symbols": SYMBOLS, "months": MONTHS}


class Panel:
    def __init__(self, folder: Path):
        self.frames = {}
        self.manifests = []
        self._bars = {}
        for symbol in SYMBOLS:
            rows = []
            for month in MONTHS:
                path = folder / f"{symbol}-5m-{month}.json"
                meta = json.loads(path.with_suffix(".manifest.json").read_text())
                if (meta["source"] != "EXNESS_BROKER_BID_ASK" or meta["symbol"] != symbol
                        or meta["month"] != month or digest(path) != meta["rowsSha256"]):
                    raise ValueError("NATIVE_SOURCE_HASH_OR_SCOPE_MISMATCH")
                part = json.loads(path.read_text())
                if len(part) != meta["rows"]:
                    raise ValueError("NATIVE_ROW_COUNT_MISMATCH")
                rows.extend(part)
                self.manifests.append(meta)
            f = pd.DataFrame(rows)
            f.index = pd.to_datetime(f.open_time, utc=True)
            fields = ["open", "high", "low", "close", "ask_open", "ask_high", "ask_low", "ask_close", "volume"]
            if (f.index.has_duplicates or not f.index.is_monotonic_increasing
                    or not np.isfinite(f[fields].to_numpy()).all() or (f.volume <= 0).any()
                    or (f.low <= 0).any() or (f.ask_open < f.open).any()
                    or (f.ask_close < f.close).any() or (f.ask_high < f.high).any()
                    or (f.ask_low < f.low).any()
                    or not f.symbol.eq(symbol).all() or not f.timeframe.eq("5m").all()
                    or not f.source.eq("EXNESS_BROKER_BID_ASK").all()):
                raise ValueError("INVALID_NATIVE_PRICE_ROWS")
            self.frames[symbol] = f[fields]

    def bars(self, symbol: str, minutes: int) -> pd.DataFrame:
        key = symbol, minutes
        if key not in self._bars:
            f = self.frames[symbol]
            r = f.resample(f"{minutes}min", label="right", closed="left")
            b = r.agg({"open": "first", "high": "max", "low": "min", "close": "last",
                       "ask_open": "first", "ask_high": "max", "ask_low": "min",
                       "ask_close": "last", "volume": "sum"})
            b = b.loc[r.close.count().eq(minutes // 5)].copy()
            previous = b.close.shift()
            tr = pd.concat([b.high - b.low, (b.high - previous).abs(),
                            (b.low - previous).abs()], axis=1).max(axis=1)
            b["atr"] = tr.rolling(14, min_periods=14).mean()
            self._bars[key] = b
        return self._bars[key]


def local_boundary(day, minute: int, zone: str) -> int:
    d = datetime.combine(day, time(minute // 60, minute % 60), tzinfo=ZoneInfo(zone))
    return int(d.timestamp() * 1000)


def noise_features(bars: pd.DataFrame, session: str) -> tuple[list[dict], dict]:
    """Past full sessions only; current-day suffix completeness never gates an earlier decision."""
    zone, opening, closing = SESSIONS[session]
    local = bars.index.tz_convert(zone)
    days = sorted(set(local.date))
    by_time = {int(t.timestamp() * 1000): r for t, r in bars.iterrows()}
    history = deque(maxlen=14)
    output, counts = [], Counter()
    slots = (closing - opening) // 30
    for day in days:
        if day.weekday() >= 5:
            continue
        start, end = local_boundary(day, opening, zone), local_boundary(day, closing, zone)
        rows = [by_time.get(start + 30 * MINUTE * (k + 1)) for k in range(slots)]
        if rows[0] is None:
            counts["missing_session_open"] += 1
            continue
        observed_open = float(rows[0]["open"])
        prefix = True
        sigma = np.mean(np.array(history), axis=0) if len(history) == 14 else None
        for k, row in enumerate(rows):
            prefix = prefix and row is not None
            if not prefix:
                counts["incomplete_current_prefix"] += 1
                continue
            if sigma is None:
                counts["warmup_sessions"] += 1
                continue
            if not np.isfinite(row.atr) or row.atr <= 0:
                counts["atr_unavailable"] += 1
                continue
            output.append({"at": start + (k + 1) * 30 * MINUTE, "session_end": end,
                           "day": day.isoformat(), "open": observed_open,
                           "close": float(row.close), "previous_close": observed_open if k == 0 else float(rows[k - 1].close),
                           "sigma": float(sigma[k]), "previous_sigma": 0.0 if k == 0 else float(sigma[k - 1]),
                           "atr": float(row.atr), "historical_sessions": len(history),
                           "elapsed_minutes": (k + 1) * 30})
        # Full-day observations are appended only after every current decision was formed.
        if all(r is not None for r in rows):
            history.append([abs(float(r.close) / observed_open - 1) for r in rows])
            counts["complete_sessions"] += 1
        else:
            counts["incomplete_historical_session"] += 1
    return output, dict(counts)


def relative_features(panel: Panel, lookback: int) -> tuple[list[dict], dict]:
    frames = {s: panel.bars(s, 60) for s in FX}
    close = pd.concat({s: f.close for s, f in frames.items()}, axis=1, join="inner").dropna()
    prices = pd.DataFrame({s[:3] if s.endswith("USD") else s[3:]:
                           np.log(close[s]) * (1 if s.endswith("USD") else -1) for s in FX})
    hourly = prices.diff()
    vol = hourly.rolling(lookback, min_periods=lookback).std(ddof=1).shift(1)
    scores = (prices - prices.shift(lookback)) / (vol * np.sqrt(lookback))
    scores["USD"] = 0.0
    times = close.index.asi8 // 1_000_000
    gaps = pd.Series(times, index=close.index).diff().rolling(lookback + 1).max()
    out, counts, previous = [], Counter(), None
    for i, (at, values) in enumerate(scores.iterrows()):
        now = int(times[i])
        if not np.isfinite(values.to_numpy()).all() or not np.isfinite(gaps.iloc[i]) or gaps.iloc[i] > 3 * 60 * MINUTE:
            counts["incomplete_synchronized_strength_history"] += 1
            previous = None
            continue
        ordered = sorted(((float(v), c) for c, v in values.items()), key=lambda p: (p[0], p[1]))
        weak, strong = ordered[0][1], ordered[-1][1]
        direct, inverse = strong + weak, weak + strong
        symbol = direct if direct in FX else inverse if inverse in FX else None
        direction = 1 if direct in FX else -1
        gap = ordered[-1][0] - ordered[0][0]
        matched = previous is not None and previous["at"] + 60 * MINUTE == now and previous["strong"] == strong and previous["weak"] == weak
        current = {"at": now, "strong": strong, "weak": weak, "gap": gap}
        clock = at.tz_convert("Europe/London")
        if not 8 <= clock.hour < 16:
            counts["outside_decision_session"] += 1
        elif symbol is None:
            counts["strongest_weakest_cross_not_quoted"] += 1
        elif not matched:
            counts["rank_not_persistent_two_updates"] += 1
        else:
            row = frames[symbol].loc[at]
            ny = at.tz_convert("America/New_York")
            end = local_boundary(ny.date(), 16 * 60, "America/New_York")
            if np.isfinite(row.atr) and row.atr > 0 and end - now >= 30 * MINUTE:
                out.append({**current, "previous_gap": previous["gap"], "symbol": symbol,
                            "side": direction, "close": float(row.close), "atr": float(row.atr),
                            "session_end": end, "scores": {c: float(v) for c, v in values.items()}})
        previous = current
    return out, dict(counts)
