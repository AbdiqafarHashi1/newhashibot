"""Causal features and exact declarations for the Mission C screen."""
from functools import cached_property, lru_cache

import numpy as np
import pandas as pd

from quotes import CACHE, COLUMNS, SYMBOLS, checksum, digest_rows
import json

# Half-open. September 30 and October 1 form the selection embargo.
PERIODS = {
    "discovery": (["2026-02", "2026-03"], "2026-02-09", "2026-04-01"),
    "selection": (["2026-09"], "2026-09-08", "2026-09-30"),
    "review": (["2026-09", "2026-10"], "2026-10-02", "2026-10-31"),
    "transfer": (["2026-04", "2026-05"], "2026-04-08", "2026-05-30"),
}
COMMON = ["trend_cross", "pullback", "swing_reclaim", "compression", "activity_accept",
          "activity_absorb", "band_return", "impulse_retest"]
RULES = {
    "fx": COMMON + ["strength_reversal", "strength_pullback", "fix_reversal", "shifted_fix",
                    "asia_accept", "asia_fail", "late_range_fail"],
    "gold": COMMON + ["auction_pullback", "shifted_auction", "dollar_pullback", "ny_impulse"],
    "silver": COMMON + ["gold_agreement"],
}
CONTROLS = {
    "gbp_rsi2": ("GBPUSD", "forex.native-rsi2-15-48-2-5-gbpusd-h24-v0.0008", 360),
    "yen_band": ("USDJPY", "forex.native-band-reentry-60-12-2-5", 2880),
    "gold_m15": ("XAUUSD", "gold.native-momentum-15-48-2-5", 2880),
    "gold_h1": ("XAUUSD", "gold.native-momentum-60-24-2-5", 5760),
    "gold_band": ("XAUUSD", "gold.native-band-reentry-15-48-3-5", 2880),
}
TARGETS = (.5, .75, 1., 1.25, 1.5, 2., 3.)


def minutes(s):
    return pd.Timestamp(s, tz="UTC").value // 60_000_000_000


def asset(symbol):
    return {"XAUUSD": "gold", "XAGUSD": "silver"}.get(symbol, "fx")


def declarations():
    rules = [dict(scope=group, rule=name, timeframe=15, stop="atr", hold=120, target=r)
             for group, names in RULES.items() for name in names for r in (.75, 1., 1.5)]
    return rules + [dict(scope=asset(symbol), rule=key, timeframe=60 if key in ("gold_h1", "yen_band") else 15,
                         stop="source", hold=horizon if r == 5 else 120, target=r)
                    for key, (symbol, _, horizon) in CONTROLS.items() for r in (.75, 1., 1.5, 5.)]


def load_minutes(symbol, months):
    parts = []
    for month in months:
        path = CACHE / "quotes" / f"{symbol}-{month}.npz"
        record = json.loads(path.with_suffix(".json").read_text())
        rows = np.load(path)["rows"]
        if record["symbol"] != symbol or record["month"] != month or digest_rows(rows) != record["rows_sha256"]:
            raise ValueError(f"Quote identity mismatch: {path}")
        parts.append(rows)
    result = np.concatenate(parts)
    if np.any(np.diff(result[:, 0]) <= 0):
        raise ValueError("Overlapping minute inputs")
    return pd.DataFrame(result[:, 1:], index=result[:, 0].astype("int64"), columns=COLUMNS)


def aggregate(frame, tf):
    # Every five-minute component must contain a quote. Missing prices stay absent.
    times = frame.index.to_numpy()
    operations = dict(zip(COLUMNS, ("first", "max", "min", "last", "first", "max", "min",
                                    "last", "sum", "first", "last")))
    groups = frame.groupby(times // tf)
    result = groups.agg(operations)
    if tf >= 5:
        observed = pd.Series(times // 5, index=times // tf).groupby(level=0).nunique()
        result = result[observed == tf // 5]
    result.index = (result.index + 1) * tf  # Only available at this closed bucket's end.
    return result


def clock(index):
    utc = pd.to_datetime(index, unit="m", utc=True)
    london = utc.tz_convert("Europe/London")
    ny = utc.tz_convert("America/New_York")
    return pd.DataFrame(dict(london=london.hour * 60 + london.minute, ny=ny.hour * 60 + ny.minute,
                             weekday=london.weekday, day=utc.tz_convert("Africa/Nairobi").strftime("%Y-%m-%d")),
                        index=index)


class Panel:
    def __init__(self, period, symbols=SYMBOLS):
        self.months, start, end = PERIODS[period]
        self.start, self.end = minutes(start), minutes(end)
        self.period = period
        self.daily = pd.bdate_range(start, pd.Timestamp(end) - pd.Timedelta(days=1)).strftime("%Y-%m-%d").tolist()
        self.quotes = {s: load_minutes(s, self.months) for s in symbols}
        self.grid_start = minutes(self.months[0] + "-01")

    @lru_cache(maxsize=None)
    def bars(self, symbol, tf):
        a = aggregate(self.quotes[symbol], tf)
        return a.reindex(range(self.grid_start, self.end + 1, tf))

    @lru_cache(maxsize=None)
    def features(self, symbol, tf):
        b = self.bars(symbol, tf)
        f = b.copy()
        prev = b.close.shift()
        tr = pd.concat([b.high - b.low, (b.high - prev).abs(), (b.low - prev).abs()], axis=1).max(axis=1)
        f["atr"] = tr.rolling(12).mean()
        f["prior_atr"] = f.atr.shift()
        f["ma"] = b.close.rolling(8).mean()
        f["slow"] = b.close.rolling(24).mean()
        f["trend"] = (f.ma - f.slow) / f.atr
        f["move"] = (b.close - b.close.shift(4)) / f.atr
        f["activity"] = b.ticks / b.ticks.shift().rolling(12).median()
        f["location"] = ((b.close - b.low) / (b.high - b.low).replace(0, np.nan)).fillna(.5)
        f["hi"] = b.high.shift().rolling(12).max()
        f["lo"] = b.low.shift().rolling(12).min()
        f["span"] = (b.high - b.low) / f.prior_atr
        f["spread"] = b.ask_close - b.close
        return f.join(clock(b.index))

    @lru_cache(maxsize=None)
    def pressure(self, symbol, tf):
        def pressure(currency):
            legs = []
            for pair in SYMBOLS:
                if symbol == pair or asset(pair) != "fx" or currency not in (pair[:3], pair[3:]):
                    continue
                legs.append(self.features(pair, tf).move * (1 if pair[:3] == currency else -1))
            if not legs:
                return pd.Series(np.nan, index=self.bars(symbol, tf).index)
            values = pd.concat(legs, axis=1)
            return values.mean(axis=1).where(values.notna().all(axis=1))
        if asset(symbol) != "fx":
            return -pressure("USD")
        return (pressure(symbol[:3]) - pressure(symbol[3:])) / 2

    def quote_per_usd(self, currency, at):
        if currency == "USD":
            return 1.
        inverse = currency + "USD" in self.quotes
        pair = currency + "USD" if inverse else "USD" + currency
        q = self.quotes[pair]
        # Last quote in a completed minute, never an as-of close from later in the arrival minute.
        pos = q.index.searchsorted(at) - 1
        if pos < 0 or at - q.index[pos] > 5:
            return np.nan
        row = q.iloc[pos]
        return 1 / row.close if inverse else row.ask_close

    @cached_property
    def coverage(self):
        table = {}
        for s in self.quotes:
            a = aggregate(self.quotes[s], 5)
            clocks = clock(a.index)
            active = clocks[(clocks.london > 420) & (clocks.london <= 1020)]
            counts = active.groupby("day").size()
            table[s] = {d: int(counts.get(d, 0)) for d in self.daily}
        return table


def watch_masks(panel, symbol, cfg, side):
    """Positive/negative sides use the same equations on reflected prices."""
    tf, rule = cfg["timeframe"], cfg["rule"]
    f = panel.features(symbol, tf)
    close, op = side * f.close, side * f.bid
    high, low = (f.high, f.low) if side == 1 else (-f.low, -f.high)
    hi, lo = (f.hi, f.lo) if side == 1 else (-f.lo, -f.hi)
    ma, trend, move = side * f.ma, side * f.trend, side * f.move
    loc = f.location if side == 1 else 1 - f.location
    bull = close > op
    strength = side * panel.pressure(symbol, tf)
    confirm = None
    if rule == "trend_cross":
        raw = (trend > .5) & (trend.shift() <= .5)
    elif rule in ("pullback", "strength_pullback", "dollar_pullback", "gold_agreement"):
        raw = (trend > .4) & (low < ma) & (close < op)
        if rule in ("strength_pullback", "dollar_pullback"):
            raw &= strength > .6
        elif rule == "gold_agreement":
            raw &= side * panel.features("XAUUSD", tf).move > 1
        confirm = bull & (close > ma) & (loc > .6)
    elif rule == "swing_reclaim":
        raw = (low < lo - .1 * f.atr) & (close > lo) & (loc > .55)
        confirm = bull & (close > high.shift())
    elif rule == "compression":
        raw = (high <= high.shift()) & (low >= low.shift()) & (f.span < .8)
        confirm = (close > high.shift(2)) & (f.activity > 1.1)
    elif rule in ("activity_accept", "activity_absorb"):
        if rule == "activity_accept":
            raw = (f.span > 1.4) & (f.activity > 1.5) & (loc > .8) & bull
            confirm = (close > high.shift()) & bull
        else:
            raw = (f.span > 1.4) & (f.activity > 1.5) & (low < lo) & (loc > .65)
            confirm = bull & (close > close.shift())
    elif rule == "band_return":
        band = close.rolling(16).mean() - 2 * close.rolling(16).std(ddof=0)
        raw = (close < band) & (trend.abs() < .8)
        confirm = (close > band) & bull
    elif rule in ("impulse_retest", "auction_pullback", "shifted_auction", "ny_impulse"):
        raw = (move > 1.4) & (low < close.shift()) & (close < op) & (low >= ma - .5 * f.atr)
        if rule in ("auction_pullback", "shifted_auction"):
            offset = 60 if rule == "shifted_auction" else 0
            raw &= (f.london.between(630 + offset, 675 + offset) | f.london.between(900 + offset, 945 + offset))
        if rule == "ny_impulse":
            raw &= f.ny.between(510, 640)
        confirm = bull & (close > high.shift())
    elif rule in ("strength_reversal", "fix_reversal", "shifted_fix"):
        raw = (move < -1.2) & (strength > -.25) & (loc > .35)
        if rule != "strength_reversal":
            raw &= f.london == (960 if rule == "fix_reversal" else 840)
        confirm = bull & (close > close.shift()) & (loc > .55)
    elif rule in ("asia_accept", "asia_fail", "late_range_fail"):
        # All bars of the earlier range must exist. Use only a fully closed earlier box.
        later = rule == "late_range_fail"
        begin, end = (480, 780) if later else (120, 420)
        inside = (f.london > begin) & (f.london <= end)
        box = low.where(inside).groupby(f.day).transform("min")
        top = high.where(inside).groupby(f.day).transform("max")
        complete = low.where(inside).groupby(f.day).transform("count") == (end - begin) // tf
        window = f.london.between(end + tf, end + 180) & complete
        if rule == "asia_accept":
            raw = window & (close > top) & (close.shift() <= top)
            confirm = (low <= top + .2 * f.atr) & (close > top) & bull
        else:
            raw = window & (low < box) & (close > box)
            confirm = bull & (close > high.shift())
    else:
        from generation import third_masks
        raw, confirm = third_masks(panel, symbol, tf, rule, side, f)
    active = f.london.between(420, 1019) & (f.weekday < 5)
    ready = f.close.rolling(25).count() == 25
    raw = (raw & active & ready & (f.atr > 0)).fillna(False)
    return f, raw, confirm
