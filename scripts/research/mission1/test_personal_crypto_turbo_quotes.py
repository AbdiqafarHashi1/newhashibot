import unittest

from personal_crypto_turbo_quotes import limit_geometry, trade_through


class PassiveTurboTests(unittest.TestCase):
    def test_requires_strict_trade_through_and_full_visible_size(self):
        self.assertFalse(trade_through((0,100,100,99.9,100),1,100))
        self.assertFalse(trade_through((0,1,99.99,99.9,100),1,100))
        self.assertTrue(trade_through((0,100,99.99,99.9,100),1,100))
        self.assertFalse(trade_through((0,100,100.01,100,100),-1,100))
        self.assertTrue(trade_through((0,100,100.02,100.01,100),-1,100))

    def test_rejects_small_move_and_mirrors_bracket(self):
        self.assertIsNone(limit_geometry(100,100.05,.0002,.00055))
        for start,end in ((100,100.8),(100,99.2)):
            side,entry,stop,tp=limit_geometry(start,end,.0002,.00055)
            self.assertGreater(side*(entry-stop),0)
            self.assertGreater(side*(tp-entry),0)


if __name__ == '__main__':
    unittest.main()
