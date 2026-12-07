"""Verify staggered protection and the scalp's causal price filters."""
import unittest

from personal_crypto_managed_scalp import ManagedAccount, PRIMARY, Q, SCALP, scalp_offers
from personal_crypto_two_slots import setup


class ManagedScalpTest(unittest.TestCase):
    def account(self, arm):
        filters = [
            {'filterType': 'LOT_SIZE', 'stepSize': '.001', 'minQty': '.001', 'maxQty': '1000'},
            {'filterType': 'PRICE_FILTER', 'tickSize': '.01'},
        ]
        return ManagedAccount(arm, .001, {
            'specs': {'ETHUSDT': {'filters': filters}}, 'start': 0, 'end': 10 * Q,
        })

    def test_reduction_then_stop_ratchet(self):
        a = self.account('QUARTER_BE')
        symbol = 'ETHUSDT'
        offer = setup(symbol, PRIMARY, 0, 1, 100, 96, 120, 10)
        a.admit(0, {symbol: {'o': 100}}, offer, {symbol: 100})
        p = a.positions[symbol]
        qty = p['qty']
        a.process_bar(symbol, {'t': 0, 'o': 100, 'h': 107, 'l': 97, 'c': 107}, Q)
        self.assertEqual(a.reductions, 1)
        self.assertAlmostEqual(p['qty'] / qty, .75, places=3)
        self.assertGreater(p['stop'], 96)
        self.assertLess(p['stop'], p['entry'])
        a.process_bar(symbol, {'t': Q, 'o': 107, 'h': 112, 'l': 105, 'c': 112}, 2 * Q)
        self.assertEqual(a.reductions, 1)
        self.assertGreater(p['stop'], p['entry'])

    def test_swing_closes_on_original_stop_before_partial(self):
        a = self.account('QUARTER_BE')
        symbol = 'ETHUSDT'
        a.admit(0, {symbol: {'o': 100}}, setup(symbol, PRIMARY, 0, 1, 100, 96, 120, 10),
                {symbol: 100})
        a.process_bar(symbol, {'t': 0, 'o': 100, 'h': 107, 'l': 95, 'c': 107}, Q)
        self.assertEqual(a.reductions, 0)
        self.assertEqual(a.decisions[0]['reason'], 'STOP_FIRST_OHLC')

    def test_lag_trigger_and_chase(self):
        def frame(prices):
            return {'15m': [{'t': i * Q, 'c': c, 'o': c - .2} for i, c in enumerate(prices)]}
        d = {'start': 0, 'end': 5 * Q, 'frames': {
            'BTCUSDT': frame([100, 100, 100.2, 101]),
            'ETHUSDT': frame([100, 100, 100.1, 100.3]),
            'SOLUSDT': frame([100, 100, 100.3, 100.5]),
        }}
        signal, = scalp_offers(d)
        self.assertEqual((signal['strategy_id'], signal['symbol'], signal['at']), (SCALP, 'ETHUSDT', 4 * Q))
        a = self.account('SCALP')
        a.admit(4 * Q, {'ETHUSDT': {'o': 101}}, signal, {'ETHUSDT': 101})
        self.assertEqual(a.blocked['SCALP_CHASE'], 1)
        self.assertFalse(a.positions)


if __name__ == '__main__':
    unittest.main()
