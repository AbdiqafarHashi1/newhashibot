"""Policy accounting and deterministic stress regressions."""
import unittest

from crypto_prop_2step_data import HOUR
from crypto_prop_2step_signals import DONCHIAN, FVG, Signal
from crypto_prop_v2_refined import (
    FRESH_END, FRESH_START, cap_risk_to_day, capped_debit, order_by_engine_cost,
    stressed_signals, templates_for,
)


class ResearchPolicyTests(unittest.TestCase):
    def test_partial_debit_preserves_reserve_and_respects_profit(self):
        self.assertAlmostEqual(capped_debit(656.48, 23829.88, 23250., 375.), 579.88)
        self.assertEqual(capped_debit(400., 23600., 23250., 375.), 0.)
        self.assertEqual(capped_debit(500., 25000., 23250., 375.), 500.)

    def test_second_slot_never_adds_risk_or_uses_spent_daily_room(self):
        self.assertAlmostEqual(cap_risk_to_day(25000, 500., 800., .022), .012)
        self.assertEqual(cap_risk_to_day(25000, 500., 500., .022), 0.)
        self.assertEqual(cap_risk_to_day(25000, 100., 1000., .022), .022)

    def test_same_engine_cost_order_keeps_engine_and_asset_bucket_slots(self):
        at = HOUR*30
        symbols = ('BTCUSDT', 'ETHUSDT', 'SOLUSDT')
        trade = {s: {at: {'o': 100.}} for s in symbols}
        tape = type('TapeStub', (), {'trade': trade})()
        thin = Signal('BTCUSDT', FVG, 1, 99.)
        wide = Signal('ETHUSDT', FVG, 1, 95.)
        alt = Signal('SOLUSDT', FVG, 1, 90.)
        runner = Signal('BTCUSDT', DONCHIAN, 1, 6., True)
        groups = {at: [thin, alt, wide, runner]}
        self.assertEqual(order_by_engine_cost(groups, tape)[at], [wide, alt, thin, runner])
        self.assertEqual(groups[at], [thin, alt, wide, runner])

    def test_delays_are_forward_and_missed_fill_selection_is_reproducible(self):
        groups = {i*HOUR: [Signal('BTCUSDT', FVG, 1, 100.)] for i in range(100)}
        stress = {'delay_entry': 1, 'missed': .05}
        result = stressed_signals(groups, stress)
        self.assertEqual(result, stressed_signals(groups, stress))
        self.assertEqual(list(result), [t+HOUR for t in groups])
        self.assertGreater(sum(not group for group in result.values()), 0)
        self.assertLess(sum(not group for group in result.values()), 15)

    def test_frozen_challenge_windows_do_not_overlap(self):
        starts = templates_for(FRESH_START,FRESH_END)['evaluation']
        self.assertEqual(len(starts), 3)
        for left, right in zip(starts,starts[1:]):
            self.assertLessEqual(left['end'],right['start'])


if __name__=='__main__':
    unittest.main()
