"""Closed-bar C1 FVG, C2 Donchian, and C3 weekly reclaim."""
from bisect import bisect_right
from collections import Counter,defaultdict
from dataclasses import dataclass
from statistics import mean

from crypto_prop_2step_data import HOUR,SYMBOLS
from crypto_prop_idea import atr,ema
from crypto_prop_iteration4 import adx

DAY=24*HOUR
FVG='C1_FVG'
DONCHIAN='C2_DONCHIAN'
MONDAY='C3_MONDAY'
ENGINES=(FVG,DONCHIAN,MONDAY)


@dataclass(frozen=True)
class Signal:
    symbol: str
    engine: str
    side: int
    stop: float
    fill_relative: bool=False


def aggregate(rows, hours):
    grouped=defaultdict(list)
    period=hours*HOUR
    for b in rows:
        grouped[b['t']//period*period].append(b)
    return [dict(t=at,o=group[0]['o'],h=max(b['h'] for b in group),l=min(b['l'] for b in group),
                 c=group[-1]['c'],v=sum(b['v'] for b in group))
            for at,group in grouped.items() if len(group)==hours]


def four_hour(symbol, hourly):
    h4=aggregate(hourly,4)
    daily=aggregate(hourly,24)
    daily_clock=[b['t']+DAY for b in daily]
    trend=ema([b['c'] for b in daily],50)
    slow=ema([b['c'] for b in h4],200)
    volatility,strength=atr(h4,14),adx(h4,14)
    gaps={}
    orders=defaultdict(list)
    for i,b in enumerate(h4):
        at=b['t']+4*HOUR
        di=bisect_right(daily_clock,at)-1
        width,ax=volatility[i],strength[i]
        if not width or ax is None:
            continue
        for side,(near,far) in list(gaps.items()):
            if side*(b['c']-far)<0:
                del gaps[side]
            else:
                daily_aligned=di>=49 and side*(daily[di]['c']-trend[di])>0
                excursion=b['l'] if side>0 else b['h']
                span=b['h']-b['l']
                reject=(b['c']-b['l'] if side>0 else b['h']-b['c'])/span if span else 0
                if daily_aligned and ax>20 and side*(excursion-near)<=0 and reject>=.65:
                    orders[at].append(Signal(symbol,FVG,side,far-side*.5*width))
                    del gaps[side]
        if i>=2 and abs(h4[i-1]['c']-h4[i-1]['o'])>1.2*width:
            if h4[i-2]['h']<b['l']:
                gaps[1]=(b['l'],h4[i-2]['h'])
            if h4[i-2]['l']>b['h']:
                gaps[-1]=(b['h'],h4[i-2]['l'])
        if i>=199 and ax>25 and b['v']>1.5*mean(x['v'] for x in h4[i-20:i]):
            history=h4[i-55:i]
            if b['c']>max(slow[i],max(x['h'] for x in history)):
                orders[at].append(Signal(symbol,DONCHIAN,1,2*width,True))
            if b['c']<min(slow[i],min(x['l'] for x in history)):
                orders[at].append(Signal(symbol,DONCHIAN,-1,2*width,True))
    return orders,{b['t']+4*HOUR:v for b,v in zip(h4,volatility) if v}


def weekly(symbol, hourly):
    ranges=defaultdict(list)
    pending={}
    volatility=atr(hourly,14)
    for i,b in enumerate(hourly):
        at=b['t']+HOUR
        open_day=b['t']//DAY
        weekday=(open_day+3)%7
        if weekday==0:
            ranges[open_day].append(b)
        ref=ranges.get(open_day-weekday,())
        decision_weekday=(at//DAY+3)%7
        width=volatility[i]
        if not (1<=weekday<=4 and 1<=decision_weekday<=4 and width and len(ref)==24):
            pending.clear()
            continue
        levels={1:min(x['l'] for x in ref),-1:max(x['h'] for x in ref)}
        for side,level in levels.items():
            wick=b['l'] if side>0 else b['h']
            previous=pending.pop(side,None)
            crossed=side*(level-wick)>.2*width
            fresh=(at,wick,width) if crossed else None
            candidate=previous if previous and previous[0]+HOUR==at else fresh
            if candidate and side*(b['c']-level)>0:
                yield at,Signal(symbol,MONDAY,side,candidate[1]-side*.5*candidate[2])
            elif fresh:
                pending[side]=fresh


def make_signals(trade, start, end):
    output=defaultdict(list)
    trail={}
    for s in SYMBOLS:
        hourly=list(trade[s].values())
        h4,trail[s]=four_hour(s,hourly)
        for at,orders in h4.items():
            if start<=at<end:
                output[at].extend(orders)
        for at,order in weekly(s,hourly):
            if start<=at<end:
                output[at].append(order)
    for orders in output.values():
        orders.sort(key=lambda x:(ENGINES.index(x.engine),SYMBOLS.index(x.symbol),-x.side))
    return output,trail,Counter(s.engine for orders in output.values() for s in orders)
