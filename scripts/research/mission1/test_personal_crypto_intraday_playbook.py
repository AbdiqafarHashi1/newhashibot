import unittest

from personal_crypto_intraday_playbook import (
    Setup, band_setups, cash_target, stressed_net_rr, M15,
)


class SingleTargetTests(unittest.TestCase):
    def test_cost_adjusted_target_matches_requested_net_reward_for_both_sides(self):
        for side in (1,-1):
            original = Setup(M15,'BTCUSDT','test',side,100,100-side*.75,100+side*3)
            for ratio in (.29,.75):
                with self.subTest(side=side, ratio=ratio):
                    revised = cash_target(original,100,ratio)
                    self.assertAlmostEqual(stressed_net_rr(revised,100),ratio)
                    self.assertEqual(revised.stop,original.stop)
                    self.assertEqual(revised.order()['partial_fraction'],0)
                    self.assertEqual(revised.order()['tp1'],revised.order()['target'])

    def test_cost_and_chase_gate_rejects_moved_entry(self):
        setup = Setup(M15,'BTCUSDT','test',1,100,99,103)
        self.assertIsNone(stressed_net_rr(setup,101))

    def test_vwap_signal_uses_only_prior_and_trigger_bars(self):
        def bar(i, close, low=None, high=None):
            return {'t':i*M15,'o':close,'h':high if high is not None else close+.1,
                    'l':low if low is not None else close-.1,'c':close,'v':1,'qv':close}
        previous = [bar(i,100+(-1)**i*.5) for i in range(24)]
        trigger = bar(24,99.4,98.4,99.5)
        future = bar(25,500)
        start, end = 25*M15, 26*M15
        causal = list(band_setups('BTCUSDT',previous+[trigger],start,end))
        self.assertEqual(len(causal),1)
        self.assertEqual(causal[0].side,1)
        self.assertAlmostEqual(causal[0].target,100)
        self.assertEqual(causal,list(band_setups('BTCUSDT',previous+[trigger,future],start,end)))


if __name__ == '__main__':
    unittest.main()
