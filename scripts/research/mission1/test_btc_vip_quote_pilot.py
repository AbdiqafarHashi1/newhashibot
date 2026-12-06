import unittest
from btc_vip_quote_pilot import match, SECOND

LONG=dict(at=0,side='buy',entry=100,stop=95,target=125)
SHORT=dict(at=0,side='sell',entry=100,stop=105,target=75)
def q(sec,bid=99,ask=100,qty=11):
    return (sec*SECOND,bid,ask,qty,qty)

class Arrivals(unittest.TestCase):
    def test_side_and_size(self):
        self.assertEqual(match(LONG,0,[q(0)])['status'],'marketable_snapshot')
        self.assertEqual(match(SHORT,0,[q(0)])['status'],'entry_not_marketable')
        self.assertEqual(match(SHORT,0,[q(0,100,101)])['status'],'marketable_snapshot')
        self.assertEqual(match(LONG,0,[q(0,qty=9)])['status'],'insufficient_displayed_size')
    def test_clock_gap_and_end(self):
        self.assertEqual(match(LONG,5,[q(0),q(300)])['status'],'censored_gap')
        self.assertEqual(match(LONG,15,[])['status'],'censored_end')
    def test_delay_and_invalidation(self):
        for delay in (5,15):
            quotes=[q(i) for i in range(delay*60+1)]
            self.assertEqual(match(LONG,delay,quotes)['at_us'],delay*60*SECOND)
            quotes[1]=q(1,94,95)
            self.assertEqual(match(LONG,delay,quotes)['status'],'barrier_before_arrival')
    def test_no_favorable_retry(self):
        self.assertEqual(match(LONG,0,[q(0,100,101),q(1)])['status'],'entry_not_marketable')
        self.assertEqual(match(LONG,0,[q(0,94,95)])['status'],'outside_live_geometry')
