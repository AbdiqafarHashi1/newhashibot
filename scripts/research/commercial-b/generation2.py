"""Structural value, prior-day auction, funding crowding and cross-asset dislocation."""
import numpy as np
import pandas as pd

from panel import DAY, HOUR
from strategies import Offer

FAMILIES = ("value_reclaim", "prior_day_retest", "auction_rejection", "funding_squeeze",
            "relative_exhaustion", "breadth_turn", "leader_pause")
def candidates():
    return [dict(family=f, width=w, target=r, hours=24) for f in FAMILIES
            for w in (2.5,4.) for r in (.5,.85,1.4,2.)]


def mechanisms(tape):
    bar = tape.hours
    o,h,l,c,q,buy = (bar[x] for x in ("open","high","low","close","quote_volume","taker_buy_quote_volume"))
    tr = h.combine(c.shift(),np.maximum)-l.combine(c.shift(),np.minimum)
    atr = tr.rolling(20).mean()
    # 24-hour rolling turnover-weighted typical price is a proxy, independent of venue sessions.
    value = (((h+l+c)/3)*q).rolling(24).sum()/q.rolling(24).sum()
    ends = ((c.index-1)//DAY+1)*DAY
    highs = h.groupby(ends).max().where(h.groupby(ends).count()==24).reindex(c.index,method="ffill")
    lows = l.groupby(ends).min().where(l.groupby(ends).count()==24).reindex(c.index,method="ffill")
    r24 = c/c.shift(24)-1
    complete = (r24.notna() | ~tape.observed).all(axis=1) & (tape.observed.sum(axis=1)>=10)
    cross = r24.where(tape.observed).rank(axis=1,pct=True).where(complete,axis=0)
    breadth = ((r24>0) & tape.observed).sum(axis=1).div(tape.observed.sum(axis=1)).where(complete)
    pos = (c-l)/(h-l).replace(0,np.nan)
    flow = 2*buy/q-1
    trend = c.rolling(24).mean()-c.rolling(72).mean()
    valid = c.notna().rolling(74).sum().eq(74) & tape.observed
    rate24 = {}
    for s in tape.symbols:
        with np.errstate(invalid="ignore",divide="ignore"):
            rate = tape.funding[s]/tape.native[s][:,0]
        # At a close use settlements strictly before that close.
        rate24[s] = pd.Series(rate.reshape(-1,12).sum(axis=1),index=c.index).rolling(24).sum()
    carry = pd.DataFrame(rate24)
    market = r24["BTCUSDT"]
    regime = np.where(market.abs()>.015,np.where(market>0,"up","down"),"range")
    offers = {}
    for side in (1,-1):
        location = pos if side==1 else 1-pos
        rank = cross if side==1 else 1-cross
        prior_boundary = highs if side==1 else lows
        opposite = lows if side==1 else highs
        toward = l if side==1 else h
        breadth_side = breadth if side==1 else 1-breadth
        masks = {
            "value_reclaim":(side*trend>atr) & (side*(toward-value)<0) & (side*(c-value)>0),
            "prior_day_retest":(side*(c.shift()-prior_boundary)>0) & (side*(toward-prior_boundary)<.25*atr) & (side*(c-prior_boundary)>0),
            "auction_rejection":(side*(toward-opposite)<-.25*atr) & (side*(c-opposite)>0) & (location>.6),
            "funding_squeeze":(side*carry<-.00015) & (side*(c-value)>0) & (side*flow>.04),
            "relative_exhaustion":(rank<.20) & (side*(c-c.shift(6)) < -1.5*atr) & (location>.60),
            "breadth_turn":(side*(c-value)>0) & (side*flow>0) & (rank>.40) & (rank<.80),
            "leader_pause":(rank>.80) & (side*trend>0) & (side*(c-o)<0) & (side*(toward-value)>-.25*atr),
        }
        masks["breadth_turn"] = masks["breadth_turn"].mul((breadth_side>.55) & (breadth_side.shift(3)<.4),axis=0)
        for family,mask in masks.items():
            watches = (mask & valid).fillna(False)
            # Require acceptance beyond the watch midpoint with improving price.
            confirmed = watches.shift(1,fill_value=False) & valid & (side*(c-c.shift())>0) & (side*(c-(h+l).shift()/2)>0)
            ii,jj = np.where(confirmed)
            rows = [Offer(int(c.index[i]),c.columns[j],side,float(c.iat[i,j]),float(atr.iat[i,j]),
                          .5 if pd.isna(location.iat[i,j]) else float(location.iat[i,j]),
                          family,str(regime[i]),int(c.index[i])-HOUR) for i,j in zip(ii,jj)]
            offers[family,side] = watches,rows
    return offers
