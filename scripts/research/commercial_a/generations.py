"""Subsequent discovery rules, registered before their generation is evaluated."""
import numpy as np
from signals import Features, configs, sign

BASE_DIRECTIONS=Features.directions
G2={
    "peer_jump_fail":"Require peers to retain their direction while the shocked coin reverses",
    "flow_exhaustion":"Measure reversal of actual aggressive flow after the first dislocation",
    "premium_unwind":"Use a dislocated perp/index premium returning inside its prior band",
    "quiet_repricing":"Trade residual persistence following a quiet, low-turnover consolidation",
    "dispersion_break":"Enter a leader only as cross-sectional dispersion expands from its own trailing distribution",
    "relative_flow":"Trade high-turnover residual repricing reinforced by aggressive transactions",
    "breadth_repair":"Trade a breadth inflection confirmed by a leading asset rather than a static level",
    "funding_continuation":"Price accepts the move against the side paying unusually high carry",
    "volume_climax":"A high-activity, extreme return loses price acceptance while the wider trend survives",
    "shock_acceleration":"A second price shock in the same direction and stronger turnover indicates persistent information",
}


def next_directions(self,family,tier):
    if family not in G2:
        return BASE_DIRECTIONS(self,family,tier)
    p=self.p;c=p["close"]; t=(1.,1.4)[tier]
    z=self.z;shock=z.shift(2);fx=self.flow_z
    def when(d,mask):
        return d.where(mask,0).fillna(0)
    def broad(condition):
        return np.broadcast_to(condition.to_numpy()[:,None],c.shape)
    if family=="peer_jump_fail":
        d=-sign(shock)
        peers=self.z4.median(axis=1)
        return when(d,(shock.abs()>2*t)&(d*np.log(c/c.shift(2))>.5*self.vol)&
                    ((d>0)&broad(peers>0)|(d<0)&broad(peers<0))&(d*self.location>.1))
    if family=="flow_exhaustion":
        d=-sign(shock)
        return when(d,(shock.abs()>1.8*t)&(d*fx.shift(2)<-.7)&(d*fx>.6)&(d*self.z4<0)&(d*self.location>.3))
    if family=="premium_unwind":
        old=self.basis.shift(2);d=-sign(old)
        return when(d,(old.abs()>2*t)&(self.basis.abs()<.65*old.abs())&(d*self.rz>.5)&self.basis_valid)
    if family=="quiet_repricing":
        d=sign(self.res24)
        low=self.activity.rolling(6).mean().shift(1)<.8
        return when(d,low&(self.res24.abs()>t)&(d*self.rz>1.)&(self.activity>1.25))
    if family=="dispersion_break":
        spread=self.z24.std(axis=1);limit=spread.rolling(168).quantile(.70).shift(1)
        return when(sign(self.z24),broad((spread>limit)&(spread.shift(4)<limit.shift(4)))&
                    ((self.rank>=.9)|(self.rank<=.2))&(self.z24.abs()>1.2*t))
    if family=="relative_flow":
        d=sign(self.res24)
        return when(d,(self.res24.abs()>t)&(d*fx>.9)&(self.activity>1.5)&(self.liquidity>=.4))
    if family=="breadth_repair":
        old=self.breadth.shift(4);b=self.breadth
        return when(sign(self.res24),((self.res24>t)&broad((old<-.4)&(b>old+.25)))|
                    ((self.res24<-t)&broad((old>.4)&(b<old-.25))))
    if family=="funding_continuation":
        d=-sign(self.funding)
        return when(d,(self.funding.abs()>t)&(d*self.z24>1.25)&(d*self.rz>.6)&(self.activity>.9))
    if family=="volume_climax":
        d=-sign(shock)
        return when(d,(shock.abs()>2*t)&(self.activity.shift(2)>2.)&(d*self.res24.shift(3)>.8)&
                    (d*np.log(c/c.shift(2))>.4*self.vol)&(d*self.location>.3))
    if family=="shock_acceleration":
        d=sign(shock)
        return when(d,(shock.abs()>1.6*t)&(d*z>1.1)&(self.activity>self.activity.shift(2))&(d*self.location>.45))
    raise AssertionError(family)


def install():
    Features.directions=next_directions


def plan(generation):
    if generation=="g2":
        return configs(G2)
    raise ValueError(generation)

