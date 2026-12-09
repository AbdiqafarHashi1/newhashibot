import unittest
from types import SimpleNamespace

import numpy as np
import pandas as pd

from market import aggregate, clock
from paper import Replay, financing_units, stats
from portfolio import select_events
from quotes import COLUMNS
from ticks import waiting_entry
from july import observe, condition


class PaperTest(unittest.TestCase):
    def setUp(self):
        replay = Replay.__new__(Replay)
        self.r = replay
        self.times = np.arange(12)
        replay.panel = SimpleNamespace(end=12)
        replay.times = {"XAUUSD":self.times}
        self.q = np.array([[100.,100.2,99.9,100.,100.1,100.3,100.,100.1,5,t*60000+10,t*60000+50000] for t in self.times])
        replay.values = {"XAUUSD":self.q}
        replay.fx = lambda currency,at: 1.
        self.e = dict(at=0,symbol="XAUUSD",side=1,entry=100.1,risk=1.)
        self.cfg = dict(hold=8,target=1.)

    def test_executable_sides_and_timeout_costs(self):
        long=self.r.trade(self.e,self.cfg,0,False,True)
        short=self.r.trade(dict(self.e,side=-1,entry=100.),self.cfg,0,False,True)
        self.assertAlmostEqual(long["entry"],100.12)
        self.assertAlmostEqual(short["entry"],99.98)
        self.assertAlmostEqual(long["net_r"],-.21)
        self.assertAlmostEqual(short["net_r"],-.21)
        self.assertEqual(stats([long,short])["wins"],0)

    def test_same_minute_is_stop_first_and_open_gap_is_not_capped(self):
        self.q[1,1:3] = [102.,98.]
        both=self.r.trade(self.e,self.cfg,0,False,True)
        self.assertEqual(both["state"],"stop")
        self.assertTrue(both["simultaneous_levels"])
        self.assertNotIn("1.0",both["target_minutes_before_original_stop"])
        self.q[1,0]=98.2
        self.assertAlmostEqual(self.r.trade(self.e,self.cfg,0,False,True)["exit_before_slip"],98.2)

    def test_short_trade_accrues_rollover_at_the_effective_new_york_close(self):
        for date, expected in (("2026-02-11 22:00",3),("2026-03-26 21:00",1),("2026-03-28 21:00",0)):
            t = pd.Timestamp(date,tz="UTC").value // 60_000_000_000
            self.assertEqual(financing_units(t-1,t),expected)
            self.assertEqual(financing_units(t,t+1),0)
        start = pd.Timestamp("2026-03-26 20:56",tz="UTC").value // 60_000_000_000
        self.r.times["XAUUSD"] = self.times + start
        self.r.panel.end += start
        self.assertAlmostEqual(self.r.trade(dict(self.e,at=start),self.cfg,0,False,True)["financing_quote"],.01001)

    def test_delays_cannot_buy_after_a_front_run_or_chase(self):
        self.q[1,1]=102.
        self.assertEqual(self.r.trade(self.e,self.cfg,5)["state"],"invalid_before_arrival")
        self.q[1,1]=100.2
        self.q[5,4]=100.65
        self.assertEqual(self.r.trade(self.e,self.cfg,5)["state"],"outside_entry_zone")
        self.assertEqual(self.r.trade(self.e,self.cfg,15)["state"],"missing_arrival")

    def test_gaps_and_boundaries_never_imply_a_resolved_win(self):
        keep=np.array([0,1,8,9,10,11])
        self.r.times["XAUUSD"]=self.times[keep]
        self.r.values["XAUUSD"]=self.q[keep]
        self.assertEqual(self.r.trade(self.e,dict(self.cfg,hold=10),0)["state"],"unresolved_gap")
        self.r.panel.end=1
        self.assertEqual(self.r.trade(self.e,self.cfg,0)["state"],"unresolved_cutoff")

    def test_waiting_uses_first_eligible_later_quote_and_fixed_expiry(self):
        self.q[6,4]=99.9
        o=waiting_entry(self.r,self.e,self.cfg,5,False,.15)
        self.assertEqual(o["first_quote_ms"],360010)
        self.assertEqual(o["exit_at"],8)
        self.q[2,0]=102
        self.assertEqual(waiting_entry(self.r,self.e,self.cfg,5,False,.15)["state"],"invalid_before_arrival")

    def test_causal_aggregation_and_london_dst(self):
        q=pd.DataFrame(self.q,index=self.times,columns=COLUMNS)
        self.assertTrue(aggregate(q.drop(index=range(5,10)),15).empty)
        self.assertEqual(list(aggregate(q,5).index),[5,10,15])
        t=[pd.Timestamp(d,tz="UTC").value//60000000000 for d in ("2026-03-27 07:00","2026-03-30 07:00")]
        self.assertEqual(clock(t).london.tolist(),[420,480])

    def test_signed_groups_and_cooldown_end(self):
        es=[dict(symbol=s,side=side,at=t,identity=str(i),score=9-i) for i,(s,side,t) in enumerate(
            [("GBPUSD",1,60),("EURUSD",1,60),("USDJPY",1,60),("XAUUSD",1,120),("XAGUSD",1,120)])]
        accepted,rejected=select_events(es)
        self.assertEqual([r["symbol"] for r in accepted],["GBPUSD","USDJPY","XAUUSD"])
        self.assertEqual([r["reason"] for r in rejected],["shared_directional_exposure"]*2)

    def test_second_publisher_uses_only_prior_timely_paired_quotes(self):
        bounds=np.array([60000,180000])
        ts=np.array([59900,179500,179200,180000])
        bid=np.array([100.,100.8,50.,200.])
        seen={}
        observe(bounds,(ts,bid,bid+.1,np.array([True]*4),np.array([True,True,False,True])),seen)
        self.assertEqual(condition(dict(at=3,side=1),seen)["state"],"PASS")
        self.assertEqual(condition(dict(at=3,side=-1),seen)["state"],"INSUFFICIENT_SIGNED_MOVE")
        self.assertEqual(seen[180000][0],179500)
        self.assertEqual(condition(dict(at=4,side=1),seen)["state"],"STALE_OR_ABSENT")


if __name__=="__main__":
    unittest.main()

