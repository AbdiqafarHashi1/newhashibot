"""Exercise slot direction, aggregate budget and range entry geometry."""
import unittest

from personal_crypto_two_slots import ConcurrentAccount, PRIMARY, range_offer

BTC, ETH, SOL = 'BTCUSDT', 'ETHUSDT', 'SOLUSDT'


class TwoSlotsTest(unittest.TestCase):
    def account(self, name='PULLBACK_2'):
        filters = [
            {'filterType': 'LOT_SIZE', 'stepSize': '.001', 'minQty': '.001', 'maxQty': '1000'},
            {'filterType': 'PRICE_FILTER', 'tickSize': '.01'},
        ]
        return ConcurrentAccount(name, 2, 1, .001, {
            'specs': {s: {'filters': filters} for s in (BTC, ETH, SOL)}, 'start': 0, 'end': 100,
        })

    def place(self, account, symbol, side=1, mark=100):
        signal = {'symbol': symbol, 'strategy_id': PRIMARY, 'reference': 100, 'side': side,
                  'stop': 100 - side * 4, 'target': 100 + side * 20,
                  'tp1': 100 + side * 20, 'partial_fraction': 0, 'maximum_hold_ms': 10}
        marks = {s: 100 for s in (BTC, ETH, SOL)}
        marks[BTC] = mark
        account.admit(1, {symbol: {'o': 100}}, signal, marks)

    def test_distinct_assets_and_two_slots(self):
        a = self.account()
        self.place(a, BTC)
        self.place(a, BTC)
        self.place(a, ETH, mark=101)
        self.place(a, SOL, mark=101)
        self.assertEqual(set(a.positions), {BTC, ETH})
        self.assertEqual(a.concurrent_entries, 1)
        self.assertLessEqual(a.peak_admission_risk, 3)
        self.assertEqual(a.blocked['SYMBOL_LOCK'], 1)
        self.assertEqual(a.blocked['POSITION_CAP'], 1)

    def test_risk_budget_respects_open_loss(self):
        a = self.account()
        self.place(a, BTC)
        self.place(a, ETH, mark=98)
        self.assertEqual(set(a.positions), {BTC})
        self.assertEqual(a.blocked['CORRELATED_CRYPTO_RISK_CAP'], 1)

    def test_opposite_side_policy(self):
        a = self.account('PULLBACK_2_OPPOSITE')
        self.place(a, BTC)
        self.place(a, ETH, mark=101)
        self.place(a, SOL, side=-1, mark=101)
        self.assertEqual(set(a.positions), {BTC, SOL})
        self.assertEqual(a.blocked['SAME_DIRECTION'], 1)

    def test_range_requires_quiet_macro_regime_and_single_swept_side(self):
        window = [{'h': 106, 'l': 100, 'c': 102 + i % 2} for i in range(48)]
        good = {'o': 99.6, 'h': 102, 'l': 99.45, 'c': 100.1}
        result = range_offer(BTC, 10, window, good, 1, 19.9)
        self.assertEqual((result['side'], result['stop']), (1, 99.2))
        self.assertIsNone(range_offer(BTC, 10, window, good, 1, 20))
        self.assertIsNone(range_offer(BTC, 10, window, {**good, 'h': 107}, 1, 19.9))


if __name__ == '__main__':
    unittest.main()
