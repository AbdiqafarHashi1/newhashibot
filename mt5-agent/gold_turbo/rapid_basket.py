"""Rapid basket child planning. Risk is shared; leverage is read from the broker.
Never send or retry an order here. A caller must reconcile each preceding child.
"""
from dataclasses import replace
import math
from .strategy_contracts import common_rejection

def rapid_child_plan(book, snapshot, now_ms):
    plan=book.base_plan
    if book.state!='OPEN' or book.config.rapid_children<=1 or len(book.orders)>=book.config.rapid_children:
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
