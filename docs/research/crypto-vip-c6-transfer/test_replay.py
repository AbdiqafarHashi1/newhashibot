import unittest
from replay import score


class SubscriberProxyChecks(unittest.TestCase):
    def test_delayed_subscriber_cannot_enter_after_target_touched(self):
        native = {0: (100, 115, 99, 100, 1), 900: (100, 101, 95, 96, 1)}
        self.assertEqual(score(native, 900, [], 0, 100, 90, 1, 15, 0),
                         ("missed", None, 900))

    def test_ambiguous_bar_scores_stop_first(self):
        native = {0: (100, 120, 88, 100, 1)}
        self.assertEqual(score(native, 900, [], 0, 100, 90, 1, 0, 0),
                         ("stop", -1, 900))

    def test_censored_trade_is_not_a_win_or_loss(self):
        native = {0: (100, 101, 99, 100, 1)}
        self.assertEqual(score(native, 900, [], 0, 100, 90, 1, 0, 0),
                         ("censored", None, 900))

    def test_round_trip_cost_and_paid_funding(self):
        native = {0: (100, 110, 99, 110, 1), 900: (110, 115, 109, 114, 1)}
        reason, r, close = score(native, 900, [(900, 0.001, 110)], 0, 100, 90, 1, 0, 15)
        self.assertEqual((reason, close), ("target", 1800))
        self.assertAlmostEqual(r, (13.5-0.15-0.17025-0.11)/10)


if __name__ == "__main__":
    unittest.main()
