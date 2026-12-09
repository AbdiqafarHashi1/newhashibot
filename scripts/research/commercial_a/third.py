"""Third generation, on the same discovery years and the previously frozen forward horizon."""
import numpy as np
from signals import Features, configs, sign
import generations

THIRD = {
    "idiosyncratic_exhaustion":"Isolated shock retraces while its BTC-beta residual switches sign",
    "systemic_flush":"Broad forced selling or buying exhausts, followed by synchronized recovery",
    "discount_repair":"Post-shock reversal starts after a perp/index discount or premium normalizes",
    "slow_trend_rejection":"A countertrend displacement fails inside a persistent five-day trend",
    "index_leads":"Index moves before the tradable contract and the latter begins to confirm",
    "inventory_release":"Accumulated taker imbalance is released when prices escape a narrow range",
    "weekend_inventory":"Weekend low-turnover displacement normalizes as counterparties return",
    "sector_dispersion":"An outlier breaks its own range while cross-sectional dispersion and activity rise",
}


def directions(self,family,tier):
    if family not in THIRD:
        return generations.next_directions(self,family,tier)
    t=(1.,1.4)[tier];c=self.p["close"];rs=self.res24;shock=self.z.shift(2);d=-sign(shock)
    def broad(x):
        return np.broadcast_to(x.to_numpy()[:,None],c.shape)
    def select(side,mask):
        return side.where(mask,0).fillna(0)
    rr=np.log(c/c.shift(2))/self.vol
    if family=="idiosyncratic_exhaustion":
        return select(d,(shock.abs()>2*t)&(self.rz.shift(2).abs()>1.5)&(d*rr>.6)&(d*self.rz>.3)&
                      broad(self.z.shift(2).median(axis=1).abs()<1.))
    if family=="systemic_flush":
        shock_market=self.z.shift(2).median(axis=1)
        return select(d,(shock.abs()>1.6*t)&(self.activity.shift(2)>1.5)&(d*rr>.6)&
                      ((d>0)&broad(shock_market<-1.3)|(d<0)&broad(shock_market>1.3)))
    if family=="discount_repair":
        old=self.basis.shift(2)
        return select(d,(shock.abs()>1.6*t)&(d*old<-1)&(d*(self.basis-old)>.7)&(d*rr>.4))
    if family=="slow_trend_rejection":
        strength=self.ret.rolling(120).sum()/(self.vol*np.sqrt(120))
        return select(d,(shock.abs()>1.6*t)&(d*strength.shift(3)>1)&(d*rr>.6)&(d*self.location>.4))
    if family=="index_leads":
        idx=np.log(self.p["index"]).diff()/self.vol
        delta=idx.shift(1)-self.z.shift(1)
        s=sign(delta)
        return select(s,(delta.abs()>.35*t)&(s*idx.shift(1)>1.2)&(s*self.z>.5)&(s*self.location>.35))
    if family=="inventory_release":
        flow=self.flow_z.rolling(12).mean().shift(1);s=sign(flow)
        return select(s,(flow.abs()>.35*t)&(self.ratio.shift(1)<.85)&(s*self.z>1.3)&(self.activity>1.25))
    if family=="weekend_inventory":
        weekend=((self.clock//86400+3)%7)>=5
        return select(d,(shock.abs()>1.6*t)&(d*rr>.5)&(self.activity.shift(2)<1.5)&weekend[:,None])
    if family=="sector_dispersion":
        disp=self.rz.std(axis=1)
        s=sign(rs)
        return select(s,(rs.abs()>1.2*t)&broad(disp>disp.rolling(168).quantile(.8).shift(1))&
                      ((s>0)&(c>self.dh)|(s<0)&(c<self.dl))&(self.activity>1.5))
    raise AssertionError(family)


def install():
    Features.directions=directions


def plan(generation):
    return configs(THIRD)

