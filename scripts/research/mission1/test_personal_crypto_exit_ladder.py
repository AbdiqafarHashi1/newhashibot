"""Verify price excursion chronology and costed stop math."""
import unittest

from personal_crypto_exit_ladder import ExitAccount, mark_excursion, net_stop


class ExitLadderTest(unittest.TestCase):
    def position(self, side=1):
        return {
            'side': side, 'entry': 100., 'stop': 98. if side == 1 else 102.,
            'target': 110. if side == 1 else 90., 'qty': 5., 'fee_rate': .0005, 'slip': .001,
            'entry_fee_remaining': .25, 'funding_remaining': .07, 'tick': .001, 'unit_r': 2.,
        }

    def test_stop_first_omits_ambiguous_high(self):
        bar = {'o': 102, 'h': 108, 'l': 97}
        self.assertEqual(mark_excursion(self.position(), bar, 90), 2)

    def test_target_censors_later_intrabar_prices(self):
        bar = {'o': 100, 'h': 114, 'l': 99}
        self.assertEqual(mark_excursion(self.position(), bar, 90), 10)

    def test_costed_breakeven_and_profit_floor_both_sides(self):
        for side in (1, -1):
            p = self.position(side)
            for wanted in (0, 1):
                fill = net_stop(p, wanted) * (1 - side * p['slip'])
                per_unit = side * (fill - p['entry']) - fill*p['fee_rate'] - (
                    p['entry_fee_remaining'] + p['funding_remaining']) / p['qty']
                self.assertAlmostEqual(per_unit, wanted)

    def test_trail_ratchets_after_confirmed_close_and_never_loosens(self):
        account = ExitAccount('TRAIL', 2, .001, {'specs': {}, 'start': 0, 'end': 1})
        p = self.position()
        account.ratchet(p, 103.9)
        self.assertEqual(p['stop'], 98.)
        account.ratchet(p, 105)
        self.assertEqual(p['stop'], 102.)
        account.ratchet(p, 104)
        self.assertEqual(p['stop'], 102.)


if __name__ == '__main__':
    unittest.main()
