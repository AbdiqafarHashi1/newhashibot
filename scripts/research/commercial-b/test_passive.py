import unittest

import numpy as np

from panel import FIVE, HOUR
from passive import limit_trade


class ConditionalLimit(unittest.TestCase):
    def run_path(self, rows, lag=0, hours=4, last=None, side=1):
        base=np.array([[100.,101.,99.,100.]]*60)
        base[:len(rows)] = rows
        if side == -1:
            base = 200 - base[:,[0,2,1,3]]
        carry=np.zeros(len(base))
        carry[1]=.3
        proposal=dict(at=0,side=side,price=100.,stop=100.-side*10,target=100.+side*20,deadline=4*HOUR)
        return limit_trade(base,carry,0,last if last is not None else 5*HOUR,proposal,.25,hours,lag)

    def test_price_touch_does_not_fill_or_count(self):
        res=self.run_path([[100,103,97.5,99]],hours=1)
        self.assertEqual((res["status"],res["until"]),("order_expired",HOUR))
        self.assertNotIn("gross_r",res)

    def test_late_subscriber_misses_an_earlier_fill(self):
        res=self.run_path([[100,102,97,101]],lag=15)
        self.assertEqual(res["status"],"entry_before_arrival")

    def test_adverse_sequence_in_the_fill_bar(self):
        res=self.run_path([[100,121,97,100],[100,102,80,90]])
        self.assertEqual((res["entry"],res["exit"],res["status"]),(97.5,90.,"stop"))
        self.assertTrue(res["ambiguous_entry_bar"])
        self.assertEqual(res["funding_r"],.03)
        self.assertEqual(res["filled_at"],FIVE)

    def test_resting_order_gaps_and_new_customer_cannot_enter(self):
        rows=[[100,101,99,100],[85,91,83,90]]
        res=self.run_path(rows)
        self.assertEqual((res["entry"],res["exit"],res["gross_r"]),(97.5,85.,-1.25))
        self.assertEqual(self.run_path(rows,lag=5)["status"],"invalidated_on_arrival")

    def test_short_and_censoring(self):
        row=self.run_path([[100,101,97,99],[99,122,98,115]],side=-1)
        self.assertEqual((row["entry"],row["exit"],row["status"]),(102.5,80.,"target"))
        censored=self.run_path([[100,103,97.,99]],last=HOUR)
        self.assertEqual(censored["status"],"open_at_cutoff")
        self.assertNotIn("gross_r",censored)

    def test_front_run_without_an_entry(self):
        res=self.run_path([[100,125,99,121]])
        self.assertEqual(res["status"],"target_before_fill")
