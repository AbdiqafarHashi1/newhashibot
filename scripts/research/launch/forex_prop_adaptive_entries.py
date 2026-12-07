"""Completed-bar routing for the three adaptive Forex Prop engines."""
from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from math import sqrt

from forex_prop_stage_entries import Wilder, aggregate, indicators, latest, utc_day

SYMBOLS = ('XAUUSD','GBPJPY','USDJPY','EURUSD')
BREAKOUT = 'SESSION_BREAKOUT'
PULLBACK = 'H1_PULLBACK'
REVERSION = 'RANGE_REVERSION'
ENGINE_PRIORITY = {BREAKOUT:0, PULLBACK:1, REVERSION:2}


@dataclass(frozen=True)
class Order:
    symbol: str
    side: int
    stop: float
    source: str
    stop_cap: float | None = None
    limit: float | None = None


@dataclass(frozen=True)
class IndicatorBar:
    at: int
    ohlc: tuple
    atr: float | None
    adx: float | None
    rsi: float | None
    ema20: float | None
    ema50: float | None
    bands: tuple | None


class Ema:
    def __init__(self, length):
        self.length = length
        self.seed = []
        self.value = None

    def add(self, close):
        if self.value is None:
            self.seed.append(close)
            if len(self.seed) == self.length:
                self.value = sum(self.seed)/self.length
        else:
            self.value += 2*(close-self.value)/(self.length+1)
        return self.value


def features(quotes, period, minimum):
    prior_close = None
    ema20, ema50 = Ema(20), Ema(50)
    gains, losses = Wilder(7), Wilder(7)
    closing = deque(maxlen=20)
    for at, bar, _, atr, adx in indicators(aggregate(quotes, period, minimum)):
        close = bar[3]
        rsi = None
        if prior_close is not None:
            move = close-prior_close
            gain, loss = gains.add(max(0.,move)), losses.add(max(0.,-move))
            if gain is not None:
                rsi = 100*gain/(gain+loss) if gain+loss else 50.
        prior_close = close
        closing.append(close)
        bands = None
        if len(closing)==20:
            mean = sum(closing)/20
            width = 2.2*sqrt(sum((value-mean)**2 for value in closing)/20)
            bands = mean-width, mean+width
        yield IndicatorBar(at,bar,atr,adx,rsi,ema20.add(close),ema50.add(close),bands)


def trend(adx):
    return adx >= 23 if adx is not None else None


def boxes(quotes, symbol):
    start, stop = (180,450) if symbol=='GBPJPY' else (0,390)
    result = {}
    for at, bar in quotes.items():
        if start<=at%1440<stop:
            day=at//1440
            old=result.get(day,(float('-inf'),float('inf')))
            result[day]=max(old[0],bar.bid[1]),min(old[1],bar.bid[2])
    return result,stop


def breakout_order(symbol, bar, previous, hourly, daily, box, attempts):
    if not (box and previous and previous.atr and hourly.atr and daily and daily.atr):
        return None
    high, low = box
    if not .4*daily.atr<=high-low<=1.6*daily.atr:
        return None
    close = bar.ohlc[3]
    side = 1 if close>high+.1*previous.atr else -1 if close<low-.1*previous.atr else 0
    if side and side not in attempts:
        attempts.add(side)
        return Order(symbol,side,low if side==1 else high,BREAKOUT,1.8*hourly.atr)
    return None


def pullback_order(symbol, bar, prior, h4, recent):
    if (len(recent)!=5 or not prior or prior.at+60!=bar.at or prior.rsi is None
            or not bar.atr or bar.ema50 is None or not h4 or h4.ema50 is None):
        return None
    o, _, _, close = bar.ohlc
    if h4.ema20>h4.ema50 and close>bar.ema50 and prior.rsi<30 and close>max(o,prior.ohlc[1]):
        return Order(symbol,1,min(b.ohlc[2] for b in recent)-.5*bar.atr,PULLBACK)
    if h4.ema20<h4.ema50 and close<bar.ema50 and prior.rsi>70 and close<min(o,prior.ohlc[2]):
        return Order(symbol,-1,max(b.ohlc[1] for b in recent)+.5*bar.atr,PULLBACK)
    return None


def reversion_order(symbol, bar, prior):
    if (not prior or prior.at+15!=bar.at or prior.rsi is None or not prior.bands
            or not bar.bands or not bar.atr):
        return None
    o, high, low, close = bar.ohlc
    if not bar.bands[0] <= close <= bar.bands[1]:
        return None
    if prior.ohlc[3]<prior.bands[0] and prior.rsi<20 and close>o:
        return Order(symbol,1,min(low,prior.ohlc[2])-.6*bar.atr,REVERSION)
    if prior.ohlc[3]>prior.bands[1] and prior.rsi>80 and close<o:
        return Order(symbol,-1,max(high,prior.ohlc[1])+.6*bar.atr,REVERSION)
    return None


def index_bars(series):
    return {bar.at:i for i,bar in enumerate(series)}


def build_adaptive_orders(quotes, clock, start):
    orders, atr15, counts = defaultdict(list), defaultdict(dict), defaultdict(Counter)
    for symbol in SYMBOLS:
        bars=quotes[symbol]
        m15=list(features(bars,15,3))
        h1=list(features(bars,60,12))
        h4=list(features(bars,240,38))
        daily=list(features(bars,1440,180))
        m_index,h_index=index_bars(m15),index_bars(h1)
        box_ranges, box_close = boxes(bars,symbol)
        attempts = defaultdict(set)
        for at,m,h,f,d in zip(clock,
                latest(((b.at,b) for b in m15),clock),latest(((b.at,b) for b in h1),clock),
                latest(((b.at,b) for b in h4),clock),latest(((b.at,b) for b in daily),clock)):
            if m and m[1].atr:
                atr15[symbol][at]=m[1].atr
            if at<start or not h:
                continue
            regime=trend(h[1].adx)
            if regime is None:
                continue
            if at in m_index:
                i=m_index[at]
                previous=m15[i-1] if i else None
                order=None
                if regime and max(420,box_close)<=at%1440<=840:
                    order=breakout_order(symbol,m15[i],previous,h[1],d[1] if d else None,
                                         box_ranges.get(at//1440),attempts[at//1440])
                elif not regime:
                    order=reversion_order(symbol,m15[i],previous)
                if order:
                    orders[at].append(order)
            if regime and at in h_index:
                i=h_index[at]
                if i>=4:
                    order=pullback_order(symbol,h1[i],h1[i-1],f[1] if f else None,h1[i-4:i+1])
                    if order:
                        orders[at].append(order)

    priority={s:i for i,s in enumerate(SYMBOLS)}
    for at, group in orders.items():
        group.sort(key=lambda o:(ENGINE_PRIORITY[o.source],priority[o.symbol]))
        for order in group:
            counts[utc_day(at).isoformat()[:7]][order.source] += 1
    return orders, atr15, counts
