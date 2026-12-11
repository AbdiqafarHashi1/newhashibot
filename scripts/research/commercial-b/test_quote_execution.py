import unittest

import numpy as np

from carry_capacity import funding_window
from panel import HOUR, stamp
from quote_audit import score


class QuoteExecution(unittest.TestCase):
    def setUp(self):
        self.start=stamp("2025-07-01")
        ticks=np.arange(2*3600+121)*1_000_000+self.start*1000
        self.book={"local_timestamp":ticks,"timestamp":ticks,"bid_price":np.full(len(ticks),50.),
                   "ask_price":np.full(len(ticks),50.01),"bid_amount":np.full(len(ticks),100.),
                   "ask_amount":np.full(len(ticks),100.)}
        self.offer=dict(confirmed_at=self.start,side=1,price=50.,stop=49.,target=51.25,entry_min=49.7,
                        entry_max=50.3,arrivals={"0":{},"15":{}})
        self.funding=np.zeros(300)

    def test_two_hour_exit_cannot_use_a_later_target(self):
        self.book["bid_price"][7201:]=51.3
        self.book["ask_price"][7201:]=51.31
        r=score(self.book,self.offer,"2025-07-01",15,self.funding,self.start,horizon_hours=2)
        self.assertEqual(r["status"],"time_exit")
        self.assertEqual(r["closed_local_us"],(self.start+2*HOUR)*1000)
        self.assertLess(r["net_r"]["15"],0)

    def test_earlier_invalidation_and_missing_entry_size_remain_unfilled(self):
        self.book["bid_price"][120]=48.9
        hit=score(self.book,self.offer,"2025-07-01",15,self.funding,self.start,2)
        self.assertEqual(hit["status"],"invalidated_before_entry")
        self.book["ask_amount"][0]=1
        self.assertEqual(score(self.book,self.offer,"2025-07-01",0,self.funding,self.start,2)["status"],"insufficient_entry_size")

    def test_funding_capacity_uses_only_visible_actual_settlements(self):
        anchor=self.start
        rows=[(anchor+i*8*HOUR,8,.0001) for i in range(6)]
        t=[r[0] for r in rows]
        observed=funding_window(rows,t,anchor+25*HOUR)
        self.assertAlmostEqual(observed,.0003)
        rows[-1]=(t[-1],8,.01)
        self.assertEqual(funding_window(rows,t,anchor+25*HOUR),observed)
        gap=rows[:2]+rows[3:]
        self.assertIsNone(funding_window(gap,[r[0] for r in gap],anchor+25*HOUR))
