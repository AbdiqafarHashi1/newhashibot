"""Check sizing bounds and quote scalp behavior independently of venue credentials."""
import unittest

from personal_crypto_30pct import SizedAccount
from personal_crypto_quote_scalp import SECOND, choose_side, executable_exits


def quote(mid, ask_qty=1, bid_qty=3):
    return (0, ask_qty, mid + .01, mid - .01, bid_qty)


class AggressiveGrowthTest(unittest.TestCase):
    def test_one_and_two_slot_risk_limits(self):
        data = {'specs': {}, 'start': 0, 'end': 100}
        single = SizedAccount(3, 0, .001, data)
        self.assertEqual(single.limits['max_positions'], 1)
        self.assertEqual(single.limits['correlated_open_risk_pct'], 3)
        pair = SizedAccount(3, 1.5, .001, data)
        self.assertEqual(pair.limits['max_positions'], 2)
        self.assertEqual(pair.limits['correlated_open_risk_pct'], 4.5)
        self.assertEqual(pair.limits['peak_loss_pct'], 20)

    def test_pressure_and_pullback_are_required(self):
        prices = [100, 100.16, 100.15, 100.14, 100.13, 100.12, 100.11]
        self.assertEqual(choose_side([quote(p) for p in prices]), 1)
        self.assertEqual(choose_side([quote(p, 3, 1) for p in prices]), 0)
        self.assertEqual(choose_side([quote(p) for p in prices[:-1]] + [None]), 0)

    def test_trip_uses_executable_side(self):
        entry = quote(100)
        data = {SECOND: quote(100.24), 2 * SECOND: quote(100.27)}
        self.assertEqual(executable_exits(data, 0, entry, 1, 3 * SECOND), (2 * SECOND, 'TARGET'))


if __name__ == '__main__':
    unittest.main()
