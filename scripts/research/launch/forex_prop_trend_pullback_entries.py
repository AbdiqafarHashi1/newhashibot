"""Causal H1 and M15 inputs for the split trend-pullback replay."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date

from forex_prop_adaptive_entries import Ema, Order
from forex_prop_stage_entries import Wilder, aggregate, latest, utc_day

SYMBOLS = ('XAUUSD','GBPUSD','USDJPY','EURUSD')
SETUP = 'H1_M15_EMA_REJECTION'
HOLIDAYS = frozenset(date(2026,m,d) for m,d in (
    (4,3),(4,6),(5,4),(5,25),(6,19),(7,3),(8,31),(9,7),(10,12),
))


@dataclass(frozen=True)
class Bar:
    at: int
    ohlc: tuple
    ema9: float | None
    ema20: float | None
    ema50: float | None
    atr: float | None


def features(quotes, period):
    ema9,ema20,ema50=Ema(9),Ema(20),Ema(50)
    atr=Wilder()
    previous=None
    for at,ohlc,_ in aggregate(quotes,period,period//5):
        o,high,low,close=ohlc
        anchor=o if previous is None else previous
        a=atr.add(max(high-low,abs(high-anchor),abs(low-anchor)))
        previous=close
        yield Bar(at,ohlc,ema9.add(close),ema20.add(close),ema50.add(close),a)


def h1_gate(series):
    for i,bar in enumerate(series):
        direction=0
        if i>=3:
            prior=series[i-3]
            if prior.at+180==bar.at and prior.ema50 is not None and bar.ema50 is not None:
                close=bar.ohlc[3]
                if close>bar.ema50>prior.ema50:
                    direction=1
                elif close<bar.ema50<prior.ema50:
                    direction=-1
        yield bar.at,direction


def rejection(symbol, direction, bar, preceding):
    if (not direction or bar.ema50 is None or not bar.atr or len(preceding)!=3
            or preceding[0].at+45!=bar.at or preceding[-1].at+15!=bar.at):
        return None
    o,high,low,close=bar.ohlc
    side=direction
    if not side*bar.ema9>side*bar.ema20>side*bar.ema50:
        return None
    if not (side*(close-o)>.5*(high-low) and side*close>side*bar.ema9):
        return None
    extreme=2 if side>0 else 1
    if not any(p.ema20 is not None and side*p.ohlc[extreme]<=side*p.ema9
               and side*p.ohlc[3]>side*p.ema20 for p in preceding):
        return None
    swing=side*min(side*p.ohlc[extreme] for p in (*preceding,bar))
    return Order(symbol,side,swing-side*.5*bar.atr,SETUP)


def build_entries(quotes, clock, start):
    orders, atr15, counts=defaultdict(list),{},defaultdict(Counter)
    holidays=defaultdict(Counter)
    for symbol in SYMBOLS:
        bars=list(features(quotes[symbol],15))
        trend=list(h1_gate(list(features(quotes[symbol],60))))
        clocks=[b.at for b in bars]
        atr15[symbol]={at:point[1] for at,point in zip(
            clock,latest(((b.at,b.atr) for b in bars if b.atr is not None),clock)) if point}
        for i,(bar,hour) in enumerate(zip(bars,latest(trend,clocks))):
            if i<3 or bar.at<start or not hour or bar.at-hour[0]>=60 or not 420<=bar.at%1440<=990:
                continue
            order=rejection(symbol,hour[1],bar,bars[i-3:i])
            if not order:
                continue
            day=utc_day(bar.at)
            if day in HOLIDAYS:
                holidays[day.isoformat()][symbol] += 1
            else:
                orders[bar.at].append(order)
                counts[day.isoformat()[:7]][symbol] += 1
    return orders,atr15,counts,holidays
