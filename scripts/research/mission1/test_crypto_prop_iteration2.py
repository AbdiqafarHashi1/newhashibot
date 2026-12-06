import unittest

from crypto_prop_iteration2 import H, Q, confirmation_breakout, passive_touch


class Iteration2Tests(unittest.TestCase):
    def test_passive_buy_must_remain_non_marketable_and_trade_through(self):
        start = 8 * H
        rows = {start + i * Q: dict(t=start + i * Q, o=101, h=102, l=100)
                for i in range(4)}
        rows[start + 3 * Q]['l'] = 98
        self.assertEqual(passive_touch(rows, start, 1, 100), ('C_EXPIRED', None))
        rows[start + 2 * Q]['l'] = 99
        self.assertEqual(passive_touch(rows, start, 1, 100),
                         ('C_STRICT_TRADE_THROUGH', rows[start + 2 * Q]))
        rows[start]['o'] = 100
        self.assertEqual(passive_touch(rows, start, 1, 100), ('C_POST_ONLY_CANCEL', None))

    def test_passive_short_respects_data_gaps_and_cutoff(self):
        start = 21 * H - Q
        rows = {start: dict(t=start, o=99, h=100, l=98),
                start + Q: dict(t=start + Q, o=99, h=102, l=98)}
        self.assertEqual(passive_touch(rows, start, -1, 100), ('C_EXPIRED', None))
        self.assertEqual(passive_touch(rows, start - Q, -1, 100), ('C_GAP_CANCEL', None))
        rows[start]['h'] = 101
        self.assertEqual(passive_touch(rows, start, -1, 100),
                         ('C_STRICT_TRADE_THROUGH', rows[start]))

    def test_breakout_stays_pending_until_next_close_and_rejects_reentry(self):
        bars = [dict(t=i * 4 * H, o=100, h=101 if i < 108 else 100.1,
                     l=99 if i < 108 else 99.9, c=100, v=100)
                for i in range(122)]
        bars[120].update(h=104, c=103, v=300)
        bars[121].update(h=104, c=103.5)
        at = bars[121]['t'] + 4 * H
        early, _, _ = confirmation_breakout('BTCUSDT', bars, at - 4 * H, at)
        self.assertEqual(early, [])
        passed, _, funnel = confirmation_breakout('BTCUSDT', bars, at, at + 1)
        self.assertEqual([s['at'] for s in passed], [at])
        self.assertEqual(funnel['D_NEXT_CLOSE_CONFIRMED'], 1)
        bars[121]['c'] = 100
        rejected, _, funnel = confirmation_breakout('BTCUSDT', bars, at, at + 1)
        self.assertEqual(rejected, [])
        self.assertEqual(funnel['D_NEXT_CLOSE_FAILED'], 1)


if __name__ == '__main__':
    unittest.main()
