import unittest

from personal_excursion import BAR, measure


class ExcursionTest(unittest.TestCase):
    def test_short_closing_bar_extreme_is_excluded(self):
        trade = dict(position_id='1', symbol='BTC', strategy_id='x', opened=0,
                     closed=2*BAR, holding_minutes=30, entry=100, initial_stop=110,
                     quantity=1, risk_money=10, net=-10, reason='STOP_FIRST_OHLC')
        fills = [dict(at=2*BAR, side=-1, quantity=1, exit=110, gross=-10)]
        prices = {0:dict(h=104, l=98, c=99), BAR:dict(h=110,l=50,c=55)}
        row = measure(trade, fills, prices, [], [])
        self.assertEqual(row['preclose_mfe_price_r'], .2)
        self.assertEqual(row['preclose_mae_price_r'], -.4)
        self.assertEqual(row['first_favorable_close_minutes'], 15)
        self.assertFalse(row['eligible'])


if __name__ == '__main__':
    unittest.main()
