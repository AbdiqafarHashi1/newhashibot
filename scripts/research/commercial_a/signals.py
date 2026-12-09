"""Causal hourly features and entry definitions for the Mission A fixed-panel study."""
from pathlib import Path
from zipfile import ZipFile
import numpy as np
import pandas as pd

from inputs import EVIDENCE, ROOT, STORE, claim_usage
from data import read_json, checksum

H = 3600
TRAIN = (1735689600,1767225600)  # 2025 UTC
VALID = (1767225600,1793491200)  # Jan 1 to Nov 1, 2026
WARM = 1727740800
FAMILIES = {
    "scheduled_null":"Clock-matched alternating side control",
    "absolute":"Volatility-scaled absolute momentum control",
    "residual":"BTC-beta-neutral residual repricing persists",
    "residual_pullback":"Idiosyncratic trend resumes after a countertrend hour",
    "rotation":"Cross-sectional volatility-adjusted winners and losers persist",
    "basis_revert":"Large perp/index premium with reversal signals temporary inventory pressure",
    "funding_fade":"Crowded funding and a failed directional move signal position unwinding",
    "jump_accept":"A prior shock retains its price displacement on a quieter confirming close",
    "jump_fail":"Failure to retain a prior shock signals liquidity-driven overshoot",
    "liquid_continue":"High-turnover asset-specific directional innovations persist",
    "thin_revert":"Less liquid panel members revert after unusually large displacement",
    "retest":"Breakout retested and defended by the next hourly close",
    "failed_break":"A close back inside a previous daily boundary signals failed price discovery",
    "breadth_divergence":"An asset holding direction against broad market pressure leads recovery",
    "flow_continue":"Aggressive buyer or seller imbalance predicts short-horizon continuation",
    "absorb":"Strong aggressive trade flow without directional progress indicates passive absorption",
    "vwap_revert":"An excursion from rolling volume-weighted value in a quiet regime reverts",
    "compression_release":"Low recent volatility followed by directional range expansion",
}
# The same two strength thresholds and three execution styles are variations, not additional mechanisms.
EXITS = {"quick":(1.25,1.5,12),"swing":(2.,1.8,36),"runner":(3.,2.2,72)}
NAIVE = {"scheduled_null","absolute"}


def archived(path):
    with ZipFile(path) as z:
        with z.open(z.namelist()[0]) as f:
            return pd.read_csv(f)


def read_panel(end):
    manifest=read_json(EVIDENCE/"inputs.json")
    indexes=read_json(EVIDENCE/"index-manifest.json")
    claim_usage(STORE,"crypto","2024-10-01T00:00:00Z",pd.Timestamp(end,unit="s",tz="UTC").isoformat(),
                "development","mission-A-hourly-discovery")
    clock=np.arange(WARM,end,H)
    symbols=manifest["symbols"]
    ix=pd.Index(clock)
    panel={k:pd.DataFrame(index=ix,columns=symbols,dtype=float)
           for k in ("open","high","low","close","turnover","buy","index","rate","mark")}
    for r in [*manifest["objects"],*indexes["objects"]]:
        if pd.Timestamp(r["start"]).timestamp()>=end:
            continue
        kind=r.get("data_type","index")
        symbol=r.get("instrument",r.get("symbol"))
        url=r["urls"][0] if "urls" in r else r["url"]
        is_daily="/daily/" in url
        path=STORE/("index" if kind=="index" else "archives/"+kind)/url.split("/")[-1]
        if checksum(path)!=r["sha256"]:
            raise ValueError(f"Digest mismatch {path.name}")
        df=archived(path)
        at=df.iloc[:,0].astype("int64")
        if kind=="fundingRate":
            t=(at/3600000).round().astype("int64")*H
            fields={"rate":2}
        else:
            t=at//1000
            fields=({"mark":1} if kind=="markPriceKlines" else {"index":4} if kind=="index" else
                    {"open":1,"high":2,"low":3,"close":4,"turnover":7,"buy":10})
        for name,column in fields.items():
            values=pd.Series(df.iloc[:,column].values,index=t)
            if is_daily:
                empty=panel[name].loc[t,symbol].isna()
                values=values[empty.to_numpy()]
            panel[name].loc[values.index,symbol]=values.values
    for k in ("open","high","low","close","turnover","buy","mark"):
        if panel[k].isna().any().any():
            raise ValueError("Incomplete verified "+k)
    return clock,symbols,panel


def sign(x):
    return np.sign(x)


class Features:
    def __init__(self,end):
        self.clock,self.symbols,self.p=read_panel(end)
        p=self.p
        c,h,l,o=p["close"],p["high"],p["low"],p["open"]
        r=np.log(c).diff()
        self.ret=r
        self.vol=r.rolling(48).std().shift(1).clip(lower=.0001)
        self.z=r/self.vol
        self.z4=r.rolling(4).sum()/(2*self.vol)
        self.z24=r.rolling(24).sum()/(np.sqrt(24)*self.vol)
        btc=r["BTCUSDT"]
        beta=r.rolling(168).cov(btc).div(btc.rolling(168).var(),axis=0).shift(1).clip(-3,3)
        self.res=r-beta.mul(btc,axis=0)
        self.rv=self.res.rolling(72).std().shift(1).clip(lower=.0002)
        self.rz=self.res/self.rv
        self.res24=self.res.rolling(24).sum()/(np.sqrt(24)*self.rv)
        tr=np.maximum(h-l,np.maximum((h-c.shift()).abs(),(l-c.shift()).abs()))
        self.atr=tr.rolling(24).mean()
        self.location=(2*c-h-l)/(h-l).replace(0,np.nan)
        self.flow=(2*p["buy"]/p["turnover"].replace(0,np.nan)-1)
        self.flow_z=(self.flow-self.flow.rolling(48).mean().shift(1))/self.flow.rolling(48).std().shift(1).clip(lower=.01)
        self.activity=p["turnover"]/p["turnover"].rolling(72).median().shift(1)
        # Rank within the predeclared benchmark only, on the preceding FULL UTC day.
        day=self.clock//86400
        daily=p["turnover"].groupby(day).sum().shift()
        self.liquidity=daily.rank(axis=1,pct=True,method="first").reindex(day).set_axis(c.index)
        self.rank=self.z24.rank(axis=1,pct=True,method="first")
        self.breadth=sign(self.z24).mean(axis=1)
        basis=c/p["index"]-1
        self.basis=(basis-basis.rolling(168,min_periods=144).mean().shift(1))/basis.rolling(168,min_periods=144).std().shift(1).clip(lower=.0001)
        self.basis_valid=basis.notna()
        fund=p["rate"].ffill(limit=8)
        self.funding=(fund-fund.rolling(168).mean().shift(1))/fund.rolling(168).std().shift(1).clip(lower=.000025)
        self.dh=h.rolling(24).max().shift(1)
        self.dl=l.rolling(24).min().shift(1)
        vwap=(p["turnover"]/(c.clip(lower=.000001))).rolling(24).sum()
        self.value=(c-p["turnover"].rolling(24).sum()/vwap)/self.atr
        self.ratio=self.vol/r.rolling(168).std().shift(1).clip(lower=.0001)
        self.index_misses=int(self.basis_valid.size-self.basis_valid.sum().sum())

    def directions(self,family,tier):
        p=self.p
        c,h,l,o=p["close"],p["high"],p["low"],p["open"]
        z,rs,loc,flow=self.z,self.res24,self.location,self.flow_z
        t=(1.0,1.5)[tier]
        def gated(direction,mask):
            return direction.where(mask,0).fillna(0)
        def both(up,down):
            return up.astype(int)-down.astype(int)
        if family=="scheduled_null":
            # Clock/symbol deterministic comparator independent of returns.
            k=self.clock[:,None]//H+np.arange(len(self.symbols))[None,:]
            return pd.DataFrame(np.where(k%(18+6*tier)==0,1-2*((k//(18+6*tier))%2),0),index=c.index,columns=c.columns)
        if family=="absolute":
            return gated(sign(self.z24),self.z24.abs()>1.25*t)
        if family=="residual":
            return gated(sign(rs),(rs.abs()>t)&(sign(rs)*self.rz>.25)&(self.ratio<1.5))
        if family=="residual_pullback":
            return gated(sign(rs),(rs.abs()>t)&(sign(rs)*z.shift(1)<-.4)&(sign(rs)*loc>.4))
        if family=="rotation":
            return both((self.rank>=.9)&(self.z24>t)&(self.liquidity>=.4),
                        (self.rank<=.2)&(self.z24<-t)&(self.liquidity>=.4))
        if family=="basis_revert":
            return gated(-sign(self.basis),(self.basis.abs()>1.5*t)&(sign(self.basis)*loc<-.25))
        if family=="funding_fade":
            return gated(-sign(self.funding),(self.funding.abs()>1.3*t)&(sign(self.funding)*self.z4<-.8))
        if family=="jump_accept":
            shock=z.shift(2)
            return gated(sign(shock),(shock.abs()>2*t)&(sign(shock)*np.log(c/c.shift(2))>0)&(z.abs()<1.1))
        if family=="jump_fail":
            shock=z.shift(2)
            return gated(-sign(shock),(shock.abs()>2*t)&(sign(shock)*np.log(c/c.shift(2))<-.5*self.vol)&(sign(shock)*loc<0))
        if family=="liquid_continue":
            return gated(sign(self.rz),(self.liquidity>=.6)&(self.rz.abs()>1.5*t)&(self.activity>1.4)&(self.rz*loc>0))
        if family=="thin_revert":
            return gated(-sign(z),(self.liquidity<=.4)&(z.abs()>2*t)&(self.activity>1.3)&(loc.abs()<.6))
        if family=="retest":
            up=self.dh.shift(1);down=self.dl.shift(1)
            return both((c.shift()>up)&(l<=up+.15*self.atr)&(c>up)&(loc>.3*t),
                        (c.shift()<down)&(h>=down-.15*self.atr)&(c<down)&(loc<-.3*t))
        if family=="failed_break":
            return both((l<self.dl-.1*t*self.atr)&(c>self.dl)&(loc>.4*t),
                        (h>self.dh+.1*t*self.atr)&(c<self.dh)&(loc<-.4*t))
        if family=="breadth_divergence":
            return both((rs>t)&(self.z4>0)&np.broadcast_to((self.breadth<-.4).values[:,None],c.shape),
                        (rs<-t)&(self.z4<0)&np.broadcast_to((self.breadth>.4).values[:,None],c.shape))
        if family=="flow_continue":
            return gated(sign(flow),(flow.abs()>1.5*t)&(sign(flow)*loc>.45)&(self.activity>1.25))
        if family=="absorb":
            return gated(-sign(flow),(flow.abs()>1.5*t)&(sign(flow)*loc<-.15)&(self.activity>1.25))
        if family=="vwap_revert":
            return gated(-sign(self.value),(self.value.abs()>1.4*t)&(self.ratio<.85)&(sign(self.value)*loc<0))
        if family=="compression_release":
            return gated(sign(z),(self.ratio.shift(1)<.75)&(z.abs()>1.6*t)&(sign(z)*loc>.6))
        raise ValueError(f"Unknown mechanism {family}")

    def events(self,candidate,start,end):
        d=self.directions(candidate["family"],candidate["tier"]).to_numpy()
        # Rows are completed hours. A signal first becomes actionable at the NEXT opening timestamp.
        at=self.clock+H
        mask=(at>=start)&(at<end)
        i,j=np.nonzero((d!=0)&mask[:,None])
        width=self.atr.to_numpy()[i,j]*candidate["width"]
        valid=np.isfinite(width)&(width>0)&(i+1<len(at))
        return i[valid]+1,j[valid],d[i[valid],j[valid]].astype(int),width[valid]


def configs(families=FAMILIES):
    return [dict(id=f"{f}.{tier}.{exit_id}",family=f,tier=tier,exit=exit_id,reward=r,width=w,hours=h)
            for f in families for tier in (0,1) for exit_id,(r,w,h) in EXITS.items()]

