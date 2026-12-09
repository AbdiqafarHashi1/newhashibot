"""Independent 1H entry signals with closed 4H trend and range context."""
from collections import defaultdict
from dataclasses import dataclass

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view


@dataclass(frozen=True)
class Signal:
    symbol: str
    engine: str
    side: int
    stop_distance: float
    second_target: float | None = None
    vwap_aligned: bool = False


def rollup(prices, factor):
    bars = prices.reshape(-1, factor, 5)
    return np.column_stack((
        bars[:,0,0], bars[:,:,1].max(axis=1), bars[:,:,2].min(axis=1),
        bars[:,-1,3], bars[:,:,4].sum(axis=1),
    ))


def seed_smooth(values, period, weight):
    result = np.full(len(values), np.nan)
    start = np.flatnonzero(np.isfinite(values))[0] + period - 1
    result[start] = values[start-period+1:start+1].mean()
    for index in range(start+1, len(values)):
        result[index] = result[index-1] + weight*(values[index]-result[index-1])
    return result


def ema(values, period):
    return seed_smooth(values, period, 2/(period+1))


def wilder(values, period=14):
    return seed_smooth(values, period, 1/period)


def safe_ratio(numerator, denominator):
    return np.divide(numerator, denominator, out=np.zeros_like(numerator), where=denominator!=0)


def rsi(close):
    change = np.diff(close, prepend=np.nan)
    gain, loss = wilder(np.maximum(change, 0)), wilder(np.maximum(-change, 0))
    mean_move = gain+loss
    return np.where(mean_move==0, 50, 100*safe_ratio(gain, mean_move))


def atr(prices):
    _, high, low, close, _ = prices.T
    prev = np.roll(close, 1)
    true_range = np.maximum.reduce([high-low, abs(high-prev), abs(low-prev)])
    true_range[0] = high[0]-low[0]
    return wilder(true_range)


def adx(prices):
    _, high, low, _, _ = prices.T
    up = np.diff(high, prepend=np.nan)
    down = -np.diff(low, prepend=np.nan)
    plus = np.where(up>np.maximum(0,down),up,0.)
    minus = np.where(down>np.maximum(0,up),down,0.)
    plus[0] = minus[0] = np.nan
    plus, minus = wilder(plus), wilder(minus)
    return wilder(100*safe_ratio(abs(plus-minus), plus+minus))


def rolling(values, period, std=False):
    windows = sliding_window_view(values, period)
    result = windows.std(axis=1) if std else windows.mean(axis=1)
    return np.concatenate((np.full(period-1,np.nan),result))


def session_vwap(prices):
    _, high, low, close, volume = prices.T
    traded_value = ((high+low+close)/3*volume).reshape(-1,24)
    return safe_ratio(traded_value.cumsum(axis=1), volume.reshape(-1,24).cumsum(axis=1)).ravel()


def build_signals(data):
    events = defaultdict(list)
    for symbol, (trades, _, _) in data.items():
        hourly = rollup(trades, 4)
        four_hour = rollup(hourly, 4)
        o, h, l, c, volume = hourly.T
        rsi_hour, atr_hour, ema_hour = rsi(c), atr(hourly), ema(c,20)
        sma = rolling(c,20)
        bands = 2.2*rolling(c,20,std=True)
        volume_history = np.roll(rolling(volume,20),1)
        volume_history[0] = np.nan
        close_four, ema_four, adx_four = four_hour[:,3], ema(four_hour[:,3],50), adx(four_hour)
        vwap = session_vwap(hourly)
        for i in range(1,len(hourly)-1):
            opening_hour = i+1
            if opening_hour % 24 >= 23:
                continue
            last_full_four = opening_hour//4-1
            if last_full_four < 49:
                continue
            trend = adx_four[last_full_four]
            center = ema_hour[i]
            bar_range = h[i]-l[i]
            if trend>=20 and 42<=rsi_hour[i]<=62 and volume[i]>1.2*volume_history[i] and bar_range>0:
                trend_slope = close_four[last_full_four]-ema_four[last_full_four]
                direction = int(np.sign(trend_slope))
                strong = direction*(c[i]-o[i]) >= .5*bar_range
                near_end = (h[i]-c[i] if direction>0 else c[i]-l[i]) <= .25*bar_range
                touched = l[i]<=center<=h[i] and direction*(c[i]-center)>0
                if strong and near_end and touched:
                    aligned = direction*(c[i]-vwap[i])>0
                    events[opening_hour*4].append(Signal(symbol,'I1',direction,1.2*atr_hour[i],vwap_aligned=aligned))
            lower = sma[i]-bands[i]
            prior_pierced = l[i-1]<sma[i-1]-bands[i-1] and rsi_hour[i-1]<28
            if trend<22 and prior_pierced and c[i]>o[i] and lower<c[i]<sma[i]+bands[i]:
                events[opening_hour*4].append(Signal(symbol,'I2',1,1.3*atr_hour[i],second_target=sma[i]))
    return {bar: sorted(signals,key=lambda signal: signal.engine) for bar,signals in events.items()}

def retest_entries(data, entries):
    """Require a 15m rejection on a shallow retest before next-bar entry."""
    confirmed = defaultdict(list)
    for start, candidates in entries.items():
        for signal in candidates:
            prices = data[signal.symbol][0]
            reference = prices[start-1,3]
            side = signal.side
            for i in range(start,min(start+3,len(prices)-1)):
                decision = i+1
                if decision//96!=start//96 or decision%96>=23*4:
                    break
                opening,high,low,closing,_ = prices[i]
                adverse = low if side>0 else high
                excursion = side*(reference-adverse)
                if (.20*signal.stop_distance<=excursion<=.75*signal.stop_distance
                    and side*(closing-opening)>0 and side*(closing-reference)>0):
                    confirmed[decision].append(signal)
                    break
    return {bar:sorted(group,key=lambda signal: signal.engine) for bar,group in confirmed.items()}
