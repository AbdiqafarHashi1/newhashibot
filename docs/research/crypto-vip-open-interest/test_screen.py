import unittest
from screen import FIVE,label,match

class ScreenTests(unittest.TestCase):
    def test_future_metric_ignored_and_missing_stamp(self):
        points={0:100,3*FIVE:99,4*FIVE:300}
        self.assertEqual(label(points,4*FIVE),'shrink')
        del points[3*FIVE]
        self.assertIsNone(label(points,4*FIVE))

    def test_exact_matching_no_reuse(self):
        a=('BTCUSDT',1,1);b=('ETHUSDT',1,1)
        events=[(a,'neutral',1),(a,'neutral',2),(b,'accumulation',3),(a,'shrink',4),(a,'accumulation',5),(a,'shrink',6),(a,'shrink',7)]
        self.assertEqual(list(match(events)),[('BTCUSDT',6,2,5)])
