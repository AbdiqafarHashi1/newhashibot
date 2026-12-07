"""Completed-bar breakout setups for the XAUUSD session runner."""
from collections import Counter, defaultdict

from forex_prop_adaptive_entries import BREAKOUT, Order, boxes, features, index_bars
from forex_prop_stage_entries import latest, utc_day


def signal(symbol, m15, h1, h4, daily, box):
    if (not box or not h1 or not h4 or not daily or h1.adx is None or h1.adx<20
            or not h1.atr or not m15.atr or not daily.atr or h4.ema50 is None):
        return None
    high, low = box
    if not .45*daily.atr<=high-low<=1.40*daily.atr:
        return None
    close = m15.ohlc[3]
    if close>max(high+.10*m15.atr,h4.ema50):
        return Order(symbol,1,low,BREAKOUT,1.5*h1.atr)
    if close<min(low-.10*m15.atr,h4.ema50):
        return Order(symbol,-1,high,BREAKOUT,1.5*h1.atr)
    return None


def build_symbol_orders(symbol, quotes, clock, start):
    m15 = list(features(quotes,15,3))
    h1 = list(features(quotes,60,12))
    h4 = list(features(quotes,240,38))
    daily = list(features(quotes,1440,180))
    m_index = index_bars(m15)
    ranges, box_close = boxes(quotes,symbol)
    atr, candidates = {}, {}
    for at,m,h,f,d in zip(clock,latest(((b.at,b) for b in m15),clock),
                           latest(((b.at,b) for b in h1),clock),
                           latest(((b.at,b) for b in h4),clock),
                           latest(((b.at,b) for b in daily),clock)):
        if m and m[1].atr:
            atr[at] = m[1].atr
        if at<start or at not in m_index or not max(420,box_close)<=at%1440<=840:
            continue
        order=signal(symbol,m15[m_index[at]],h[1] if h else None,f[1] if f else None,
                     d[1] if d else None,ranges.get(at//1440))
        if order:
            candidates[at]=order
    return candidates,atr


def fallback_orders(gold, gbp):
    gold_days = {at//1440 for at in gold}
    return {at:o for at,o in gbp.items() if at%1440==840 and at//1440 not in gold_days}


def setup_summary(orders):
    by_month = defaultdict(Counter)
    daily = defaultdict(set)
    for at,order in orders.items():
        month = utc_day(at).isoformat()[:7]
        by_month[month][order.symbol] += 1
        daily[(month,order.symbol)].add(at//1440)
    return {month:{symbol:dict(candidate_closes=count,setup_days=len(daily[(month,symbol)]))
                   for symbol,count in counts.items()} for month,counts in by_month.items()}
