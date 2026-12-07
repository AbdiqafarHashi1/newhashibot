"""Regression checks for the monthly upside research."""
import unittest

from personal_crypto_monthly_upside import MonthlyUpsideAccount, PRIMARY, Q, WIDTH, relative_offer


SYMBOL = 'BTCUSDT'


class MonthlyUpsideTest(unittest.TestCase):
    def account(self, arm, observations):
        lot = {'filterType': 'LOT_SIZE', 'stepSize': '.001', 'minQty': '.001', 'maxQty': '1000'}
        data = {
            'start': 0, 'end': 6 * WIDTH,
            'specs': {SYMBOL: {'filters': [lot, {'filterType': 'PRICE_FILTER', 'tickSize': '.01'}]}},
        }
        account = MonthlyUpsideAccount(arm, .001, data, observations)
        offer = {
            'strategy_id': PRIMARY, 'symbol': SYMBOL, 'side': 1, 'reference': 100,
            'stop': 94, 'target': 130, 'tp1': 130, 'partial_fraction': 0, 'maximum_hold_ms': 6 * WIDTH,
        }
        account.admit(0, {SYMBOL: {'o': 100}}, [offer], {SYMBOL: 100})
        return account

    def test_stop_precedes_partial_in_same_bar(self):
        account = self.account('RUNNER', {})
        account.process_bar(SYMBOL, {'t': 0, 'o': 100, 'h': 151, 'l': 89, 'c': 145}, Q)
        self.assertEqual(dict(account.events), {'STOP_FIRST_OHLC': 1})

    def test_gate_reads_last_confirmed_observation(self):
        account = self.account('TREND_RUNNER', {WIDTH: {SYMBOL: {'efficiency': .9}}})
        account.process_bar(SYMBOL, {'t': WIDTH-Q, 'o': 146, 'h': 151, 'l': 144, 'c': 150}, WIDTH)
        self.assertEqual(dict(account.events), {'TARGET': 1})

    def test_trail_waits_for_full_four_hour_candle(self):
        observations = {
            WIDTH: {SYMBOL: {'bar': {'t': 0}, 'atr': 2}},
            2*WIDTH: {SYMBOL: {'bar': {'t': WIDTH}, 'atr': 2}},
        }
        account = self.account('RUNNER', observations)
        account.process_bar(SYMBOL, {'t': 0, 'o': 105, 'h': 151, 'l': 104, 'c': 150}, Q)
        position = account.positions[SYMBOL]
        self.assertEqual(position['stop'], position['entry'])
        account.process_bar(SYMBOL, {'t': WIDTH-Q, 'o': 150, 'h': 163, 'l': 148, 'c': 160}, WIDTH)
        self.assertEqual(position['stop'], position['entry'])
        account.process_bar(SYMBOL, {'t': 2*WIDTH-Q, 'o': 158, 'h': 164, 'l': 155, 'c': 160}, 2*WIDTH)
        self.assertEqual(position['stop'], 154)

    def test_relative_entry_requires_three_aligned_observations(self):
        self.assertIsNone(relative_offer(WIDTH, {SYMBOL: {'week': .03}}))
        price = {'bar': {'c': 107, 'l': 100, 'h': 108}, 'prior': {'c': 100, 'l': 99, 'h': 105},
                 'fast': 103, 'prior_fast': 102, 'atr': 3}
        universe = {s: {**price, 'week': week} for s, week in
                    [('BTCUSDT', .02), ('ETHUSDT', .05), ('SOLUSDT', -.06)]}
        offer = relative_offer(WIDTH, universe)
        self.assertEqual((offer['symbol'], offer['side'], offer['at']), ('ETHUSDT', 1, WIDTH))


if __name__ == '__main__':
    unittest.main()
