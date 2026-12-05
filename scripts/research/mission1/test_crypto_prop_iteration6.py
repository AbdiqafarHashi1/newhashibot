from types import SimpleNamespace
import unittest
from unittest.mock import Mock

from crypto_prop_iteration6 import DAY, H, Q, E, G, HarvestAccount, MacroTrend, ema_cross_counts, hold_qualified


class HarvestTests(unittest.TestCase):
    def test_hourly_crossings_are_causal_and_equality_carries_side(self):
        prices = [100, 102, 98, 102, 98, 102] + [103] * 50
        candles = [dict(t=i * H, c=close) for i, close in enumerate(prices)]
        full = ema_cross_counts(candles)
        self.assertEqual(full[48 * H], 4)
        self.assertEqual(full[54 * H], 0)
        self.assertEqual(ema_cross_counts(candles[:48]), {48 * H: 4})

    def test_macro_gate_accepts_alignment_or_flatness_and_rejects_stale_prices(self):
        rising = MacroTrend([dict(t=i * 4 * H, c=100 + 2 * i) for i in range(31)])
        self.assertTrue(rising.allows(31 * 4 * H, 1))
        self.assertFalse(rising.allows(31 * 4 * H, -1))
        flat = MacroTrend([dict(t=i * 4 * H, c=100) for i in range(25)])
        self.assertTrue(flat.allows(25 * 4 * H, 1))
        self.assertTrue(flat.allows(25 * 4 * H, -1))
        self.assertFalse(flat.allows(26 * 4 * H, -1))
        self.assertFalse(flat.allows(25 * 4 * H - 1, 1))

    def test_incomplete_and_uncertain_holds_do_not_count(self):
        self.assertFalse(hold_qualified(dict(opened=0, closed=Q-1, reason='STATIC_CAPITAL_LOCK')))
        self.assertFalse(hold_qualified(dict(opened=0, closed=Q, reason='STOP_FIRST_OHLC')))
        self.assertFalse(hold_qualified(dict(opened=0, closed=Q, reason='TARGET')))
        self.assertTrue(hold_qualified(dict(opened=0, closed=Q, reason='CHALLENGE_FIVE_DAY_LOCK')))
        self.assertTrue(hold_qualified(dict(opened=0, closed=2*Q, reason='STOP_FIRST_OHLC')))

    def test_phase_targets_activate_harvest_then_lock_on_fifth_held_day(self):
        for phase, target in (('PHASE_1', 27050), ('PHASE_2', 26300)):
            with self.subTest(phase=phase):
                a = object.__new__(HarvestAccount)
                a.phase = phase
                a.cycle = SimpleNamespace(target_at=None, booked_pct=None)
                a.first_target_at = a.challenge_at = a.target_entry_days = None
                a.entry_days = {0, 1, 2, 3}
                a.harvest_attempts = {}
                a.positions = {}
                a.decisions = []
                a.limits = {'correlated_open_risk_pct': 2}
                a.balance = target + 50
                a.equity_after_close = Mock(return_value=a.balance)
                a.flatten = Mock()
                at = 3 * DAY + H
                a.handle_target(at, {}, {})
                self.assertTrue(a.harvesting)
                self.assertIsNone(a.challenge_at)
                self.assertEqual(a.trade_risk_dollars(a.balance), 37.50)
                self.assertFalse(a.entry_allowed({'strategy_id': E}, at + Q))
                fill = 4 * DAY + H
                self.assertTrue(a.entry_allowed({'strategy_id': G}, fill))
                a.entry_days.add(4)
                a.positions['BTCUSDT'] = dict(opened=fill, initial_risk=37.49)
                a.after_entry(dict(symbol='BTCUSDT', strategy_id=G), fill, {})
                a.handle_target(fill + Q - 1, {'BTCUSDT': {}}, {})
                self.assertIsNone(a.challenge_at)
                self.assertFalse(a.entry_allowed({'strategy_id': E}, fill + Q - 1))
                a.handle_target(fill + Q, {'BTCUSDT': {}}, {})
                self.assertEqual(a.challenge_at, fill + Q)
                self.assertEqual(a.final_active_days, 5)


if __name__ == '__main__':
    unittest.main()
