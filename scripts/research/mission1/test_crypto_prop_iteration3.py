import unittest

from crypto_prop_iteration3 import DAY, H, Iteration3Account, closed_daily, trend_states


class Iteration3Tests(unittest.TestCase):
    def test_utc_day_requires_six_bars_and_is_visible_only_at_its_close(self):
        higher = [dict(t=i * 4 * H, c=100 + i) for i in range(18)]
        self.assertEqual(closed_daily(higher), ([DAY, 2 * DAY, 3 * DAY], [105, 111, 117]))
        self.assertEqual(closed_daily(higher[:10] + higher[11:])[0], [DAY, 3 * DAY])
        full = trend_states(higher)
        self.assertNotIn(2 * DAY - 4 * H, full)
        self.assertEqual(full[2 * DAY], 1)
        self.assertEqual(trend_states(higher[:12]), {at: side for at, side in full.items() if at <= 2 * DAY})
        declining = [dict(bar, c=200 - i) for i, bar in enumerate(higher)]
        self.assertEqual(trend_states(declining)[2 * DAY], -1)

    def test_d3_preserves_lower_tier_and_caps_accelerated_risk(self):
        account = object.__new__(Iteration3Account)
        account.phase = 'PHASE_1'
        account.ids = ('D3',)
        self.assertEqual(account.trade_risk_dollars(24000), 125)
        self.assertEqual(account.trade_risk_dollars(25000), 250)
        self.assertEqual(account.trade_risk_dollars(26000), 260)
        account.ids = ('D2',)
        self.assertEqual(account.trade_risk_dollars(26000), 375)

    def test_new_brackets_use_stressed_price_and_mirror_both_sides(self):
        account = object.__new__(Iteration3Account)
        account.stress = True
        quote = {'BTCUSDT': {'o': 100}}
        for side, entry in ((1, 100.1), (-1, 99.9)):
            with self.subTest(side=side):
                signal = dict(strategy_id='D1', side=side, symbol='BTCUSDT', confirmed_atr=2)
                prepared = account.prepare_entry(signal, quote, 0)
                self.assertAlmostEqual(prepared['stop'], entry - side * 3)
                self.assertAlmostEqual(prepared['tp1'], entry + side * 4.5)
                self.assertEqual(prepared['target'], prepared['tp1'])
        self.assertEqual(account.runner_multiple('D1'), 3)


if __name__ == '__main__':
    unittest.main()
