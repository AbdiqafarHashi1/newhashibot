"""Focused policy tests for research-only Cell 47 V2."""
import unittest
from types import SimpleNamespace

from crypto_prop_2step_campaign import CAPITAL
from crypto_prop_2step_data import HOUR
from crypto_prop_2step_signals import DONCHIAN
from crypto_prop_v2 import (
    VARIANTS, RankData, clip, expected_target_net, net_at_exit,
    peak_throttle, profit_floor, reserve_floor, target_risk,
)


class V2PolicyTests(unittest.TestCase):
    def test_rolling_floor_boundaries(self):
        self.assertIsNone(profit_floor(.0249))
        self.assertAlmostEqual(profit_floor(.025),.0175)
        self.assertAlmostEqual(profit_floor(.0349),.0175)
        self.assertAlmostEqual(profit_floor(.035),.025)
        self.assertAlmostEqual(profit_floor(.04),.025)

    def test_post_debit_peak_hysteresis(self):
        peak = 25000.
        self.assertFalse(peak_throttle(False,24126.,peak))
        self.assertTrue(peak_throttle(False,24125.,peak))
        self.assertTrue(peak_throttle(True,24624.,peak))
        self.assertTrue(peak_throttle(True,24625.,peak,False))
        self.assertFalse(peak_throttle(True,24625.,peak))
        # A translated peak must translate the trigger as well.
        self.assertTrue(peak_throttle(False,24000*.965,24000.))

    def test_reserve_above_static_guard(self):
        self.assertAlmostEqual(reserve_floor(-.085),23250.)
        self.assertAlmostEqual(reserve_floor(-.085)-CAPITAL*(1-.085),375.)
        self.assertGreater(23556.295597903707,reserve_floor(-.085))
        self.assertLess(23173.403571029452,reserve_floor(-.085))

    def test_target_size_never_increases_risk(self):
        self.assertEqual(target_risk(.022,26850,400,1.,1.35),.022)
        self.assertEqual(target_risk(.022,26850,0,1.,1.35),.022)
        self.assertEqual(target_risk(.022,26850,150,1.,0.),.022)
        sized = target_risk(.022,26850,150,1.,1.35)
        self.assertLess(sized,.022)
        self.assertAlmostEqual(sized*26850*1.35,162.5)
        self.assertLessEqual(target_risk(.005,25000,375,1.,.1),.005)

    def test_net_targets_charge_both_fills_and_runner_cost(self):
        for side in (-1,1):
            fixed = expected_target_net(100.,2.,side,'C1')
            runner = expected_target_net(100.,2.,side,DONCHIAN)
            self.assertGreater(fixed,0.)
            self.assertGreater(runner,0.)
            self.assertLess(fixed,2.7)
            self.assertLess(runner,1.5)
            self.assertLess(net_at_exit(100.,2.,side,0.),0.)
            self.assertAlmostEqual(runner,.5*(net_at_exit(100.,2.,side,1.5)+net_at_exit(100.,2.,side,0.)))

    def test_no_future_funding_or_candles(self):
        at = 30*HOUR
        trades = {i*HOUR:{'c':100.+i} for i in range(31)}
        tape = SimpleNamespace(symbols=('BTCUSDT',),trade={'BTCUSDT':trades},
                               funding={'BTCUSDT':{20*HOUR:(8,.0001),at:(8,.99)}})
        first = RankData(tape)
        before = first.features('BTCUSDT',at)
        self.assertEqual(first.prior_funding('BTCUSDT',at),(8,.0001))
        trades[at]['c'] = 1e9
        self.assertEqual(RankData(tape).features('BTCUSDT',at),before)
        self.assertEqual(clip(10),3.)
        self.assertEqual(clip(-10),-3.)

    def test_variants_isolate_all_mechanisms(self):
        self.assertEqual(VARIANTS['V1'],())
        self.assertEqual(set(VARIANTS['Eval_V2']),{'rank','exit','size'})
        self.assertEqual(set(VARIANTS['Funded_V2']),{'roll','month_end','reserve','throttle'})
        self.assertEqual(set(VARIANTS['Combined_V2']),set(VARIANTS['Eval_V2'])|set(VARIANTS['Funded_V2']))
        for key in ('E1','E4_exit','E4_size','F2_roll','F2_month_end','F4_reserve','F4_throttle'):
            self.assertEqual(len(VARIANTS[key]),1)


if __name__=='__main__':
    unittest.main()
