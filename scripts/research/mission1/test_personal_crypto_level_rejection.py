from unittest import TestCase

from personal_crypto_level_rejection import H, WIDTH, levels, proposal


class LevelRejectionTest(TestCase):
    def test_pivot_pair_requires_second_right_hand_close(self):
        lows = (103, 102, 100, 102, 103, 100.2, 103, 104)
        bars = [dict(t=i * WIDTH, l=value, h=value + 10, c=value + 5) for i, value in enumerate(lows)]
        history = list(levels(bars))
        self.assertFalse(history[-2][2])
        self.assertEqual(history[-1][0], 32 * H)
        self.assertEqual(history[-1][2], [(1, 100.1, 20 * H)])
        self.assertEqual(list(levels(bars[:-1])), history[:-1])

    def test_rejection_mirrors_and_rejects_excessive_level_cross(self):
        long = dict(o=100.02, c=100.2, h=100.23, l=99.8)
        short = dict(o=99.98, c=99.8, h=100.2, l=99.77)
        for side, bar in ((1, long), (-1, short)):
            signal = proposal('BTCUSDT', H, bar, side, 100, 0, side)
            self.assertEqual(signal['side'], side)
            self.assertTrue(signal['aligned'])
            self.assertAlmostEqual(side * (signal['target'] / signal['reference'] - 1), .01)
        self.assertIsNone(proposal('BTCUSDT', H, long | {'l': 99.7}, 1, 100, 0, 1))
