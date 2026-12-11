"""Closed-hour watches. A watch can confirm only on the next completed hour."""
from dataclasses import dataclass
import numpy as np
import pandas as pd

from panel import HOUR

FAMILIES = ("liquid_impulse", "failed_impulse", "residual_pullback", "peer_acceptance",
            "range_sweep", "compression_break", "flow_absorption", "trend_control")
TARGETS = (0.5, 1., 1.5, 2., 3.)


@dataclass(frozen=True)
class Offer:
    at: int
    symbol: str
    side: int
    entry: float
    atr: float
    priority: float
    family: str
    regime: str
    watch_at: int


def candidates(generation=1):
    families = FAMILIES if generation == 1 else ()
    return [dict(family=f, width=w, target=r, hours=h)
            for f in families for w, h in ((1.5, 8), (2.5, 24)) for r in TARGETS]


def mechanisms(tape):
    bar = tape.hours
    o, h, l, c, q, buy = (bar[x] for x in ("open", "high", "low", "close", "quote_volume", "taker_buy_quote_volume"))
    prev = c.shift()
    # A bar and its predecessor must both exist for the true range.
    tr = (h.combine(prev, np.maximum) - l.combine(prev, np.minimum))
    atr = tr.rolling(20).mean()
    close_rank = (c-l) / (h-l).replace(0, np.nan)
    flow = 2 * buy / q - 1
    ret = c.pct_change(fill_method=None)
    r6 = c - c.shift(6)
    z = r6 / atr
    elig = tape.observed
    def peers(values):
        covered = values.notna() | ~elig
        return values.where(elig).median(axis=1).where(covered.all(axis=1) & (elig.sum(axis=1) >= 10))
    market = peers(z)
    btc = ret["BTCUSDT"]
    beta = ret.rolling(72).cov(btc).div(btc.rolling(72).var(), axis=0).shift()
    residual = ret - beta.mul(btc, axis=0)
    resid = residual.rolling(3).sum() * c / atr
    vol_ratio = q / q.shift().rolling(24).median()
    high12, low12 = h.shift().rolling(12).max(), l.shift().rolling(12).min()
    sma24, sma72 = c.rolling(24).mean(), c.rolling(72).mean()
    valid = c.notna().rolling(74).sum().eq(74) & elig
    marketside = np.sign((c["BTCUSDT"] / c["BTCUSDT"].shift(24)) - 1)
    bull = ((c["BTCUSDT"] / c["BTCUSDT"].shift(24)) - 1).abs() > 0.015
    regime = np.where(bull, np.where(marketside > 0, "up", "down"), "range")
    output = {}
    for side in (1, -1):
        reclaim = close_rank if side == 1 else 1 - close_rank
        past_edge = high12 if side == 1 else low12
        swept = ((l < low12) & (c > low12)) if side == 1 else ((h > high12) & (c < high12))
        watch = {
            "liquid_impulse": (tape.turnover_rank <= 10) & (side*z > 1.4) & (side*flow > .08) & (vol_ratio > 1.2),
            "failed_impulse": (side*z < -1.7) & (reclaim > .60) & (vol_ratio > 1.4),
            "residual_pullback": (side*resid < -.85) & (side*(sma24-sma72) > 0) & (reclaim > .50),
            "peer_acceptance": (side*z > .75) & (side*z < 2.) & (side*flow > 0),
            "range_sweep": swept & (reclaim > .65) & ((sma24-sma72).abs() < 1.5*atr),
            "compression_break": (side*(c-past_edge) > 0) & (atr.shift() < tr.shift().rolling(72).mean()*.8),
            "flow_absorption": (side*flow < -.12) & (reclaim > .7) & (vol_ratio > 1.2),
            "trend_control": (side*(sma24-sma72) > 0) & (side*(c-o) > 0) & (side*(prev-o.shift()) <= 0),
        }
        watch["peer_acceptance"] = watch["peer_acceptance"].mul(side*market > .9, axis=0)
        for family, mask in watch.items():
            watches = (mask & valid).fillna(False)
            confirms = watches.shift(1, fill_value=False) & valid & (side*(c-prev) > 0) & (reclaim > .55)
            ii, jj = np.where(confirms)
            values = []
            for i,j in zip(ii,jj):
                at = int(c.index[i])
                values.append(Offer(at, c.columns[j], side, float(c.iat[i,j]), float(atr.iat[i,j]),
                                    float(reclaim.iat[i,j]), family, str(regime[i]), at-HOUR))
            output[family,side] = (watches, values)
    return output
