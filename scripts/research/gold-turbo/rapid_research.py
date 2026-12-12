"""Offline-only alternative tick entry models; no lease or release authority."""
from dataclasses import replace
import math
from gold_turbo.rapid_basket import RapidScalper
from gold_turbo.basket_strategy import BasketEntryConfig
from gold_turbo.strategy_contracts import common_rejection, frame_at, propose, reject, context_direction

class ResearchRapid(RapidScalper):
    def __init__(self, model):
        super().__init__()
        if model not in ('IMPULSE','EXHAUSTION','BREAK_RETEST'): raise ValueError('UNKNOWN_RESEARCH_MODEL')
        self.model=model
        self.config=BasketEntryConfig(entry_ttl_ms=2000,maximum_hold_ms=5000,
            reentry_cooldown_ms=5000,minimum_net_rr=.9,target_atr=.55,
            minimum_net_target_atr=.03,minimum_stop_atr=.10,maximum_stop_atr=.65,
            trailing_trigger_r=.4,trailing_distance_atr=.12)
    def evaluate(self,snapshot,costs,now_ms):
        self.memory.observe_clock(now_ms)
        reason=common_rejection(snapshot,now_ms,1000)
        if reason:return reject(self.strategy_id,now_ms,reason)
        m1,m5=frame_at(snapshot,60000,now_ms),frame_at(snapshot,300000,now_ms)
        windows={w.seconds:w for w in snapshot.windows if w.available}
        w5,w15=windows.get(5),windows.get(15)
        if not m1 or not m5 or not w5 or not w15 or not m1.indicators.atr14 or w5.observations<5 or len(m1.usable_completed)<3:
            return reject(self.strategy_id,now_ms,'ALT_TICK_CONTEXT_REQUIRED')
        atr=m1.indicators.atr14;tick=snapshot.latest_tick
        if not all(isinstance(v,(int,float)) and math.isfinite(v) for v in (w5.move,w5.velocity,w5.directional_persistence,w15.move,w15.low_bid,w15.high_bid,w5.low_bid,w5.high_bid)):
            return reject(self.strategy_id,now_ms,'ALT_FEATURES_REQUIRED')
        # No future price or assumed spread: all geometry comes from current quote and observed past ticks.
        friction=tick.spread+2*costs.slippage_per_side+2*costs.commission_per_lot_per_side/costs.contract_size
        if friction>.28*atr:return reject(self.strategy_id,now_ms,'ALT_FRICTION_TOO_HIGH')
        hits=[];reasons=[]
        price=tick.bid;prior=m1.usable_completed[-3:]
        for sign in (1,-1):
            if sign*w5.move<max(.045*atr,1.1*tick.spread) or sign*w5.directional_persistence<.25 or sign*w5.velocity<=0:continue
            if self.model=='IMPULSE':
                if sign*w15.move<.06*atr or context_direction(m5)==-sign:continue
                extreme=w5.low_bid if sign==1 else w5.high_bid
            elif self.model=='EXHAUSTION':
                if sign*w15.move>=-.05*atr or not w15.exhaustion_candidate:continue
                extreme=w15.low_bid if sign==1 else w15.high_bid
            else:
                level=max(b.high for b in prior) if sign==1 else min(b.low for b in prior)
                if not 0<sign*(price-level)<.35*atr:continue
                if sign*((w5.low_bid if sign==1 else w5.high_bid)-level)>.06*atr:continue
                extreme=w5.low_bid if sign==1 else w5.high_bid
            dist=max(.10*atr,sign*(price-extreme)+.03*atr)
            # Need enough executable movement to clear two-sided costs and the original stop.
            target=max(.23*atr,dist*.9+2*friction)
            if dist>.65*atr or target>.65*atr:reasons.append('ALT_GEOMETRY_TOO_WIDE');continue
            d=propose(self.strategy_id,snapshot,now_ms,costs,self.memory,self.config,
                side='LONG' if sign==1 else 'SHORT',model='OFFLINE_'+self.model,
                anchor=(m1.usable_completed[-1].open_ms,self.model,sign),stop_distance=dist,
                invalidation_bid=price-sign*dist,atr=atr,target_move=target,
                features=(('offline_hypothesis',self.model),('observed_friction',friction)))
            if d.plan:hits.append(d)
            else:reasons.extend(d.reasons)
        if len(hits)!=1:
            if not hits:self.memory.clear_setup()
            return reject(self.strategy_id,now_ms,reasons[0] if reasons else 'ALT_NO_UNAMBIGUOUS_ENTRY')
        d=hits[0]
        # Runtime scenario uses the existing basket-management contract; receipt separately identifies the research model.
        return replace(d,version='0.2.0-rapid-research',plan=replace(d.plan,strategy_version='0.2.0-rapid-research'))
