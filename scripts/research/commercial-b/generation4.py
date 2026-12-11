"""Hourly dislocations in the venue premium, measured independently of a kline funding proxy."""
import numpy as np
from panel import HOUR
from premium import series
from strategies import Offer

FAMILIES = ("premium_convergence","spot_led_break","premium_liquidation","crowding_failure","premium_persistence")
def candidates():
    return [dict(family=f,width=w,hours=24,target=r) for f in FAMILIES for w in (2.5,4.) for r in (.5,1.,1.5,2.)]


def mechanisms(tape,store):
    b=tape.hours
    o,h,l,c,q,buy=(b[k] for k in ("open","high","low","close","quote_volume","taker_buy_quote_volume"))
    premium=series(store,tape)*10000
    atr=(h.combine(c.shift(),np.maximum)-l.combine(c.shift(),np.minimum)).rolling(20).mean()
    prior=premium.shift().rolling(48).median()
    width=premium.shift().rolling(48).std().clip(lower=1.)
    dislocation=(premium-prior)/width
    observed=tape.observed
    rank=premium.where(observed).rank(axis=1,pct=True).where((premium.notna()|~observed).all(axis=1),axis=0)
    valid=c.notna().rolling(74).sum().eq(74) & observed & dislocation.notna()
    r24=c/c.shift(24)-1
    pos=(c-l)/(h-l).replace(0,np.nan)
    impulse=(c-c.shift(3))/atr
    trend=c.rolling(24).mean()-c.rolling(72).mean()
    flow=2*buy/q-1
    market=r24["BTCUSDT"]
    regime=np.where(market.abs()>.015,np.where(market>0,"up","down"),"range")
    result={}
    for side in (1,-1):
        location=pos if side==1 else 1-pos
        expensive=rank if side==1 else 1-rank
        masks={
            "premium_convergence":(side*dislocation< -1.5)&(expensive<.25)&(location>.6),
            "spot_led_break":(side*impulse>1.)&(side*dislocation<-.7)&(side*trend>0),
            "premium_liquidation":(side*impulse<-1.4)&(side*dislocation<-1.4)&(q>q.shift().rolling(24).median()*1.4),
            "crowding_failure":(expensive<.2)&(side*flow<-.08)&(side*(c-o)>0),
            "premium_persistence":(side*dislocation>1.)&(side*flow>.08)&(side*impulse>.6),
        }
        for f,mask in masks.items():
            watches=(mask & valid).fillna(False)
            confirms=watches.shift(1,fill_value=False)&valid&(side*(c-c.shift())>0)&(location>.55)
            ii,jj=np.where(confirms)
            offers=[Offer(int(c.index[i]),c.columns[j],side,float(c.iat[i,j]),float(atr.iat[i,j]),
                          float(location.iat[i,j]),f,str(regime[i]),int(c.index[i])-HOUR) for i,j in zip(ii,jj)]
            result[f,side]=watches,offers
    return result
