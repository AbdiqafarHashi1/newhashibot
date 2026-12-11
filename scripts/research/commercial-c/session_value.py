"""Lagged liquid-session time-at-price levels and next-bar acceptance/rejection."""
from collections import Counter
from functools import lru_cache

import numpy as np
import pandas as pd

from market import SYMBOLS, asset, clock


def prior_session_levels(bars, days):
    """Map Nairobi signal dates to the immediately preceding London weekday's full session."""
    local = clock(bars.index)
    core = (local.london > 420) & (local.london <= 1020) & (local.weekday < 5)
    mid = ((bars.close + bars.ask_close) / 2).where(core)
    group = mid.groupby(local.day)
    bounds = group.quantile([.2, .8]).unstack().where(group.count().eq(120), axis=0)
    dates = pd.DatetimeIndex(pd.unique(days))
    previous = (dates - pd.offsets.BDay()).strftime("%Y-%m-%d")
    levels = bounds.reindex(previous).set_axis(dates.strftime("%Y-%m-%d"))
    return pd.DataFrame({"lower": days.map(levels[.2]), "upper": days.map(levels[.8])}, index=days.index)


def session_names(index):
    times = pd.to_datetime(index, unit="m", utc=True)
    def in_window(zone, start, end):
        local = times.tz_convert(zone)
        return (local.hour >= start) & (local.hour < end)
    return np.select([in_window("Asia/Tokyo", 8, 12), in_window("Europe/London", 7, 17),
                      in_window("America/New_York", 12, 15)], ["Tokyo", "London", "New York"], default="")


class SessionEntries:
    def __init__(self, panel):
        self.panel = panel

    @lru_cache(maxsize=None)
    def levels(self, symbol, tf):
        features = self.panel.features(symbol, tf)
        return prior_session_levels(self.panel.bars(symbol, 5), features.day)

    @lru_cache(maxsize=None)
    def entries(self, scope, rule):
        events, funnel = [], Counter()
        for symbol in SYMBOLS:
            if asset(symbol) != scope:
                continue
            f = self.panel.features(symbol, 15)
            levels = self.levels(symbol, 15)
            sessions = session_names(f.index)
            mid = (f.close + f.ask_close) / 2
            mid_open = (f.bid + f.ask) / 2
            warm = f.close.rolling(25).count().eq(25)
            valid = (f.index >= self.panel.start) & (f.index < self.panel.end) & (sessions != "")
            valid &= f.day.isin(self.panel.daily)
            for side in (1, -1):
                rejection = rule == "rejection"
                boundary = levels.lower if (side == 1) == rejection else levels.upper
                signed = side * (mid - boundary)
                before = side * (mid.shift() - boundary)
                crosses = (signed < 0) & (before >= 0) if rejection else (signed > 0) & (before <= 0)
                adverse = f.low if side == 1 else f.ask_high
                for i in np.flatnonzero(valid & warm & crosses):
                    funnel["watch"] += 1
                    j = i + 1
                    if j >= len(f) or f.index[j] >= self.panel.end or not warm.iat[j]:
                        funnel["missing_confirmation"] += 1
                        continue
                    if sessions[j] != sessions[i] or f.day.iat[j] != f.day.iat[i]:
                        funnel["expired_session"] += 1
                        continue
                    if side * (adverse.iat[j] - adverse.iat[i]) <= -.35 * f.atr.iat[i]:
                        funnel["invalidated"] += 1
                        continue
                    retest = side * (adverse.iat[j] - boundary.iat[i]) <= 0
                    if signed.iat[j] <= 0 or side * (mid.iat[j] - mid_open.iat[j]) <= 0 or (not rejection and not retest):
                        funnel["expired_confirmation"] += 1
                        continue
                    ref = (f.ask_close if side == 1 else f.close).iat[j]
                    atr = f.atr.iat[j]
                    extreme = min(side * adverse.iat[i], side * adverse.iat[j])
                    risk = max(.8 * atr, side * ref - extreme + .15 * atr)
                    events.append(dict(symbol=symbol, side=side, at=int(f.index[j]), watch=int(f.index[i]),
                                       day=f.day.iat[j], session=sessions[j], boundary=boundary.iat[i],
                                       entry=ref, opposite_entry=(f.close if side == 1 else f.ask_close).iat[j],
                                       risk=risk, score=min(f.activity.iat[j], 3) - 4 * f.spread.iat[j] / risk))
                    funnel["confirmed"] += 1
        return events, dict(funnel)


def declarations():
    return [dict(scope=scope, rule=rule, control=control, target=target, hold=240)
            for scope in ("fx", "gold") for rule in ("rejection", "acceptance")
            for control, target in ((False, 1.), (False, 1.5), (True, 1.))]
