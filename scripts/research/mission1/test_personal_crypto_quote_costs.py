import unittest

from personal_crypto_quote_costs import observations, summarize


class QuoteCostTests(unittest.TestCase):
    def test_touch_cost_measures_adverse_or_favorable_move_from_decision_mid(self):
        initial = (0,100,101,99,100)
        later = (1000,100,100.01,99.99,100)
        buy,sell = observations(initial,later)
        self.assertAlmostEqual(buy,1)
        self.assertAlmostEqual(sell,1)
        later = (1000,100,100.02,100.01,100)
        buy,sell = observations(initial,later)
        self.assertGreater(buy,0)
        self.assertLess(sell,0)

    def test_only_visible_executable_size_is_included(self):
        initial = (0,100,101,99,100)
        later = (1000,1,101,99,20)
        self.assertEqual(len(observations(initial,later)),1)
        self.assertEqual(observations(initial,later,10_000),[])

    def test_tail_exceedance_is_not_charged_to_all_observations(self):
        values = [.1]*990 + [2]*9 + [11]
        result = summarize(values)
        self.assertEqual(result['p99_bps'],.1)
        self.assertEqual(result['above_10_bps'],1)


if __name__=='__main__':
    unittest.main()
