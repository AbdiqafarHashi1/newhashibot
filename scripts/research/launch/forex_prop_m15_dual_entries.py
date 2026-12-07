"""Completed M15 sweep/reclaim and EMA pullback setups."""
from collections import Counter, defaultdict
from dataclasses import dataclass

from forex_prop_adaptive_entries import Ema, Order
from forex_prop_stage_entries import Wilder, aggregate, utc_day

SYMBOLS=('XAUUSD','GBPJPY')
SWEEP='M15_SWEEP_RECLAIM'
PULLBACK='M15_EMA_PULLBACK'
WINDOWS=((420,630),(750,990))


@dataclass(frozen=True)
class Bar:
    at: int
    ohlc: tuple
    atr: float | None
    ema20: float | None
    ema50: float | None
    rsi: float | None


@dataclass(frozen=True)
class Sweep:
    at: int
    side: int
    level: float
    wick: float
    atr: float

    @property
    def depth(self):
        return self.side*(self.level-self.wick)/self.atr

    def reclaims(self, close):
        return self.side*(close-self.level)>0

    def order(self, symbol):
        return Order(symbol,self.side,self.wick-self.side*.35*self.atr,SWEEP)


def session(at):
    minute=at%1440
    return next((i for i,(start,end) in enumerate(WINDOWS) if start<=minute<=end),None)


def features(quotes):
    atr, gains, losses = Wilder(),Wilder(),Wilder()
    ema20,ema50 = Ema(20),Ema(50)
    previous=None
    for at,ohlc,_ in aggregate(quotes,15,3):
        o,high,low,close=ohlc
        anchor=previous if previous is not None else o
        range_average=atr.add(max(high-low,abs(high-anchor),abs(low-anchor)))
        rsi=None
        if previous is not None:
            difference=close-previous
            up,down=gains.add(max(0.,difference)),losses.add(max(0.,-difference))
            if up is not None:
                rsi=100*up/(up+down) if up+down else 50.
        previous=close
        yield Bar(at,ohlc,range_average,ema20.add(close),ema50.add(close),rsi)


def find_sweeps(bar, preceding):
    if (not bar.atr or len(preceding)!=16 or preceding[0].at+240!=bar.at
            or preceding[-1].at+15!=bar.at):
        return ()
    high=max(b.ohlc[1] for b in preceding)
    low=min(b.ohlc[2] for b in preceding)
    return tuple(Sweep(bar.at,side,level,wick,bar.atr)
                 for side,level,wick in ((1,low,bar.ohlc[2]),(-1,high,bar.ohlc[1]))
                 if side*(level-wick)>.15*bar.atr)


def pullback(symbol, bar, preceding):
    if (len(preceding)!=2 or preceding[0].at+30!=bar.at or preceding[1].at+15!=bar.at
            or not bar.atr or bar.ema50 is None):
        return None
    prior=preceding[1]
    if prior.rsi is None or prior.ema20 is None:
        return None
    o,_,_,close=bar.ohlc
    if (bar.ema20>bar.ema50 and prior.ohlc[2]<=prior.ema20 and prior.rsi<=45
            and close>max(o,prior.ohlc[1])):
        return Order(symbol,1,min(x.ohlc[2] for x in (*preceding,bar))-.35*bar.atr,PULLBACK)
    if (bar.ema20<bar.ema50 and prior.ohlc[1]>=prior.ema20 and prior.rsi>=55
            and close<min(o,prior.ohlc[2])):
        return Order(symbol,-1,max(x.ohlc[1] for x in (*preceding,bar))+.35*bar.atr,PULLBACK)
    return None


def build_orders(quotes, start):
    orders, counts=defaultdict(list),defaultdict(Counter)
    for symbol in SYMBOLS:
        bars=list(features(quotes[symbol]))
        pending=()
        for i,bar in enumerate(bars):
            slot=session(bar.at)
            if slot is None or bar.at<start:
                pending=()
                continue
            close=bar.ohlc[3]
            confirmed=[s for s in pending if s.at+15==bar.at and session(s.at)==slot and s.reclaims(close)]
            fresh=find_sweeps(bar,bars[max(0,i-16):i])
            confirmed.extend(s for s in fresh if s.reclaims(close))
            pending=tuple(s for s in fresh if not s.reclaims(close))
            month=utc_day(bar.at).isoformat()[:7]
            if confirmed:
                chosen=max(confirmed,key=lambda s:s.depth)
                orders[bar.at].append(chosen.order(symbol))
                counts[month][SWEEP] += 1
            ema_order=pullback(symbol,bar,bars[max(0,i-2):i])
            if ema_order:
                orders[bar.at].append(ema_order)
                counts[month][PULLBACK] += 1
    for batch in orders.values():
        batch.sort(key=lambda order:(order.source!=SWEEP,SYMBOLS.index(order.symbol)))
    return orders,counts
