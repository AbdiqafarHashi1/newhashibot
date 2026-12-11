"""Synthetic execution tests, not claims of economic performance."""
from dataclasses import replace
from types import SimpleNamespace
import unittest
from gold_turbo.rapid_basket import RapidScalper, rapid_child_plan
from gold_turbo.runtime import GoldTurboRuntime
from gold_turbo.basket_strategy import BASKET_ID
from test_gold_turbo_scalpers import snapshot, tick_snapshot, COSTS
from test_gold_turbo_runtime import RuntimeTests

def impulse_snapshot():
    s=snapshot()
    frames=tuple(replace(f,regime='TREND_UP') if f.timeframe_ms==300000 else f for f in s.frames)
    atr=next(f.indicators.atr14 for f in frames if f.timeframe_ms==60000)
    ws=tuple(replace(w,available=True,observations=10,move=.35*atr,velocity=.07*atr,
        acceleration=.02*atr,directional_persistence=.85,low_bid=s.latest_tick.bid-.35*atr,
        high_bid=s.latest_tick.bid) if w.seconds in (5,15) else w for w in s.windows)
    return replace(s,frames=frames,windows=ws)

class RapidEntryTests(unittest.TestCase):
    def test_impulse_is_distinct_and_has_seconds_deadline(self):
        s=impulse_snapshot();d=RapidScalper().evaluate(s,COSTS,s.as_of_ms)
        self.assertEqual(d.entry_model,'RAPID_TICK_IMPULSE',d)
        self.assertIsNotNone(d.plan,d)
        self.assertEqual(d.plan.maximum_hold_ms,5000)
        self.assertEqual(d.plan.expires_at_ms-d.plan.created_at_ms,2000)
        self.assertGreater(d.plan.planned_net_reward,0)
        self.assertLess(d.plan.stop,d.plan.reference_entry)
        self.assertEqual(RapidScalper().evaluate(s,COSTS,s.as_of_ms+1001).decision,'NO_TRADE')
        self.assertEqual(RapidScalper().evaluate(replace(s,spread_spike=True),COSTS,s.as_of_ms).decision,'NO_TRADE')
        self.assertEqual(RapidScalper().evaluate(s,replace(COSTS,commission_per_lot_per_side=100),s.as_of_ms).decision,'NO_TRADE')
    def test_child_is_fresh_and_same_direction_no_averaging_down(self):
        s=impulse_snapshot();p=RapidScalper().evaluate(s,COSTS,s.as_of_ms).plan
        self.assertIsNotNone(p)
        b=SimpleNamespace(base_plan=p,state='OPEN',config=SimpleNamespace(rapid_children=5),
            orders={'first':SimpleNamespace(pending_lots=0)},positions={'p':SimpleNamespace(open_lots=.01)},actions={})
        child=rapid_child_plan(b,s,s.as_of_ms)
        self.assertIsNotNone(child)
        self.assertEqual(child.stop,p.stop)
        self.assertEqual(child.opportunity_id,p.opportunity_id)
        self.assertIsNone(rapid_child_plan(b,tick_snapshot(s,s.latest_tick.bid-.1),s.as_of_ms))
        self.assertIsNone(rapid_child_plan(b,s,s.as_of_ms+2001))
        b.orders['first'].pending_lots=.01
        self.assertIsNone(rapid_child_plan(b,s,s.as_of_ms))
    def test_runtime_closes_at_three_seconds_and_never_retries_uncertain_child(self):
        # Use the existing deterministic terminal integration fixture.
        h=RuntimeTests(methodName='test_demo_entry_native_sizing_protection_and_reconciliation');h.setUp()
        try:
            h.snap=impulse_snapshot();h.now=h.snap.as_of_ms;h.terminal.snap=h.snap
            h.lease.update(strategy_ids=[BASKET_ID],selection_mode='SINGLE',execution_style='RAPID_BASKET',
                risk_pct=1,rapid_children=5,rapid_child_lots=.01,session_profit_lock_pct=20)
            h.runtime.set_lease(h.lease)
            h.runtime.step()
            self.assertEqual(len(h.terminal.sends),1)
            h.advance(400);h.runtime.step()
            self.assertGreaterEqual(len(h.terminal.sends),1)
            self.assertLessEqual(len(h.terminal.sends),5)
            h.advance(3000);h.runtime.step()
            self.assertTrue(h.terminal.closes)
            self.assertFalse(h.terminal.positions)
            self.assertTrue(all(x['volume']<=.01 for x in h.terminal.sends))
        finally:h.doCleanups()

if __name__=='__main__':unittest.main()
