"""Rapid basket child planning. Risk is shared; leverage is read from the broker.
Never send or retry an order here. A caller must reconcile each preceding child.
"""
from dataclasses import replace
import math
from .strategy_contracts import common_rejection

def rapid_child_plan(book, snapshot, now_ms):
    plan=book.base_plan
    if plan.strategy_version!='0.2.0-rapid-research' or book.state!='OPEN' or book.config.rapid_children<=1 or len(book.orders)>=book.config.rapid_children:
        return None
    if now_ms>plan.expires_at_ms or common_rejection(snapshot,now_ms,1000):
        return None
    if not book.orders or any(o.pending_lots>0 for o in book.orders.values()):
        return None
    if not any(p.open_lots>0 for p in book.positions.values()) or any(a.status!='RESOLVED' for a in book.actions.values()):
        return None
    tick=snapshot.latest_tick
    sign=1 if plan.side=='LONG' else -1
    entry=tick.ask if sign==1 else tick.bid
    executable_exit=tick.bid if sign==1 else tick.ask
    # Reuse the one original stop and target. Never add to a materially
    # adverse move, chase a late move, or widen the shared stop.
    if sign*(entry-plan.reference_entry)<-plan.price_tick or abs(entry-plan.reference_entry)>.15*plan.atr_at_entry:
        return None
    if sign*(tick.bid-plan.invalidation_bid)<=0 or sign*(executable_exit-plan.stop)<=0:
        return None
    risk=sign*(entry-plan.stop)+plan.fee_slippage_price
    reward=sign*(plan.target-entry)-plan.fee_slippage_price
    if not all(math.isfinite(x) and x>0 for x in (risk,reward)) or reward/risk<.9:
        return None
    return replace(plan,reference_entry=entry,spread_at_entry=tick.ask-tick.bid,
                   planned_loss_with_costs=risk,planned_net_reward=reward)


from .basket_strategy import BASKET_ID, BasketEntryConfig
from .strategy_contracts import EntryMemory, context_direction, frame_at, propose, reject

class RapidScalper:
    """Two original, mutually exclusive tick-confirmed models.
    M1/M5 supply context; only observed fresh ticks trigger an entry.
    This is a new profile of the existing basket strategy, not a Quantum clone.
    """
    strategy_id=BASKET_ID
    def __init__(self):
        self.memory=EntryMemory()
        self.config=BasketEntryConfig(entry_ttl_ms=2000,maximum_hold_ms=5000,
            reentry_cooldown_ms=5000,minimum_net_rr=.9,
            target_atr=.40,minimum_net_target_atr=.05,
            minimum_stop_atr=.12,maximum_stop_atr=.55,
            trailing_trigger_r=.4,trailing_distance_atr=.12)
    def record_admission(self,decision,at_ms):
        self.memory.record(decision,at_ms,self.config.reentry_cooldown_ms)
    def evaluate(self,snapshot,costs,now_ms):
        self.memory.observe_clock(now_ms)
        blocked=common_rejection(snapshot,now_ms,1000)
        if blocked:return reject(self.strategy_id,now_ms,blocked)
        m1,m5=frame_at(snapshot,60000,now_ms),frame_at(snapshot,300000,now_ms)
        w5=next((w for w in snapshot.windows if w.seconds==5 and w.available),None)
        w15=next((w for w in snapshot.windows if w.seconds==15 and w.available),None)
        if not m1 or not m5 or not w5 or not w15 or not m1.indicators.atr14 or len(m5.usable_completed)<6 or w5.observations<5:
            return reject(self.strategy_id,now_ms,'RAPID_CONTEXT_REQUIRED')
        if not all(isinstance(v,(int,float)) and math.isfinite(v) for v in (w5.directional_persistence,w5.velocity,w5.move,w15.move,w15.low_bid,w15.high_bid)):
            return reject(self.strategy_id,now_ms,'RAPID_TICK_FEATURES_REQUIRED')
        atr=m1.indicators.atr14
        tick=snapshot.latest_tick
        price=tick.bid
        levels=m5.usable_completed[-6:]
        support,resistance=min(b.low for b in levels),max(b.high for b in levels)
        candidates=[];diagnostics=[]
        for sign in (1,-1):
            if sign*w5.directional_persistence<.7 or sign*w5.velocity<.025*atr or sign*w5.move<max(.10*atr,2*tick.spread):
                diagnostics.append('RAPID_TICK_CONFIRMATION_ABSENT');continue
            model=None;extreme=None
            # Directional impulse after aligned 15-second movement and M5 structure.
            if context_direction(m5)==sign and sign*w15.move>.18*atr and w5.acceleration is not None and sign*w5.acceleration>=0:
                model='RAPID_TICK_IMPULSE';extreme=price-sign*.15*atr
            # Independent reversal: actual touch/sweep of a prior closed M5 level,
            # then a strong five-second reclaim after opposite 15-second pressure.
            level=support if sign==1 else resistance
            touched=w15.low_bid<=level+.05*atr if sign==1 else w15.high_bid>=level-.05*atr
            if m5.regime in ('RANGE','TRANSITION','COMPRESSION') and touched and sign*w15.move<0 and .03*atr<sign*(price-level)<.35*atr:
                model='RAPID_LEVEL_RECLAIM';extreme=w15.low_bid if sign==1 else w15.high_bid
            if model is None:diagnostics.append('RAPID_REGIME_OR_LEVEL_ABSENT');continue
            distance=max(.12*atr,sign*(price-extreme)+.05*atr)
            if distance>.55*atr:diagnostics.append('RAPID_STOP_TOO_WIDE');continue
            # Target is a modest tick-scalp hypothesis, never estimated from
            # future movement. Skip if spread/commission leave no net reward.
            candidate=propose(self.strategy_id,snapshot,now_ms,costs,self.memory,self.config,
                side='LONG' if sign==1 else 'SHORT',model=model,
                anchor=(m1.usable_completed[-1].open_ms,model,sign),
                stop_distance=distance,invalidation_bid=price-sign*distance,atr=atr,
                target_move=max(.22*atr,min(.40*atr,abs(w5.move))),
                features=(('rapid_profile','v1'),('tick_move_5s',w5.move),('m5_regime',m5.regime)))
            if candidate.plan:candidates.append(candidate)
            else:diagnostics.extend(candidate.reasons)
        if len(candidates)!=1:
            if not candidates:self.memory.clear_setup()
            return reject(self.strategy_id,now_ms,'RAPID_NO_UNAMBIGUOUS_EDGE' if candidates or not diagnostics else diagnostics[-1],(('rejection_path',tuple(diagnostics)),))
        d=candidates[0]
        return replace(d,version='0.2.0-rapid-research',plan=replace(d.plan,strategy_version='0.2.0-rapid-research'))
