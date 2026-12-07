from collections import Counter
import unittest
from unittest.mock import patch

from crypto_prop_iteration4 import DAY, E, F, G, H, Q, FastPassAccount, capitulation, ny_breakout, supertrend


def bar(at, close, opening=None, volume=100):
    opening = close if opening is None else opening
    return dict(t=at, o=opening, h=max(opening, close)+.01, l=min(opening, close)-.01,
                c=close, v=volume)


class FastPassTests(unittest.TestCase):
    def test_risk_has_no_below_start_penalty_and_shares_remaining_exposure(self):
        account = object.__new__(FastPassAccount)
        account.limits = {'correlated_open_risk_pct': 2}
        account.positions = {}
        self.assertEqual(account.trade_risk_dollars(24_000), 312.50)
        self.assertEqual(account.trade_risk_dollars(25_374.99), 312.50)
        self.assertEqual(account.trade_risk_dollars(25_375), 500)
        account.positions = {'BTCUSDT': {'initial_risk': 312.50}}
        self.assertEqual(account.trade_risk_dollars(25_000), 187.50)

    def test_capitulation_needs_a_closed_opposite_high_volume_candle(self):
        bars = [bar(i*Q, 120-i) for i in range(30)]
        bars.append(bar(30*Q, 93, 91, 300))
        self.assertEqual(list(capitulation('BTCUSDT', bars[:-1], 0, DAY)), [])
        signals = list(capitulation('BTCUSDT', bars, 0, DAY))
        self.assertEqual([(s['strategy_id'], s['at'], s['side']) for s in signals], [(E, 31*Q, 1)])
        self.assertLess(signals[0]['stop'], bars[-2]['l'])
        bars[-1]['v'] = 220
        self.assertEqual(list(capitulation('BTCUSDT', bars, 0, DAY)), [])

    def test_ny_uses_closed_breakout_and_cuts_off_by_2030(self):
        bars = [bar(i*Q, 100+i*.05) for i in range(56)]
        bars.append(bar(56*Q, 104, 102.75, 200))
        bars.append(bar(57*Q, 105, 104, 200))
        signals = list(ny_breakout('BTCUSDT', bars, 0, DAY))
        self.assertEqual([s['at'] for s in signals], [57*Q])
        s = signals[0]
        self.assertEqual((s['strategy_id'], s['side']), (F, 1))
        self.assertEqual(s['at']+s['maximum_hold_ms'], 20*H+2*Q)

    def test_supertrend_updates_causally_and_flips_both_ways(self):
        bars = [bar(i*H, 100) for i in range(10)]
        bars.extend([bar(10*H, 110, 100), bar(11*H, 90, 110)])
        trend = supertrend(bars)
        self.assertEqual([t[0] for t in trend[-3:]], [-1, 1, -1])
        self.assertEqual(supertrend(bars[:-1]), trend[:-1])

    def test_g_trail_only_tightens_and_flip_closes_runner(self):
        account = object.__new__(FastPassAccount)
        symbol = 'BTCUSDT'
        account.positions = {symbol: {'strategy_id': G, 'side': 1, 'stop': 90, 'opened': 0}}
        account.trailing = {symbol: {H: (1, 95), 2*H: (1, 93), 3*H: (-1, 110)}}
        with patch('crypto_prop_idea.IdeaAccount.process_bar'), patch.object(account, 'exit') as exit_trade:
            for at in (H, 2*H, 3*H):
                account.process_bar(symbol, bar(at-Q, 100), at)
            self.assertEqual(account.positions[symbol]['stop'], 95)
            exit_trade.assert_called_once_with(symbol, 100, 3*H, 'SUPERTREND_FLIP')

    def test_stop_caps_are_measured_from_adverse_entry_and_g_has_no_tp(self):
        account = object.__new__(FastPassAccount)
        account.stress = True
        account.blocked = Counter()
        opening = {'BTCUSDT': {'o': 100}}
        signal = dict(symbol='BTCUSDT', strategy_id=F, stop=94, risk_cap=2, side=1, reward_r=2.8)
        prepared = account.prepare_entry(signal, opening, 0)
        self.assertAlmostEqual(prepared['stop'], 98.1)
        self.assertAlmostEqual(prepared['target'], 105.7)
        runner = account.prepare_entry(dict(signal, strategy_id=G, reward_r=None), opening, 0)
        self.assertIsNone(runner['target'])


if __name__ == '__main__':
    unittest.main()
