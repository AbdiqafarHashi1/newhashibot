from types import SimpleNamespace
import unittest
from unittest.mock import Mock

from crypto_prop_iteration5 import DAY, E, G, H, RegimeRouter, RoutedAccount, micro_lot_check


class RoutedRulesTests(unittest.TestCase):
    def test_closed_adx_boundary_and_mutual_exclusion(self):
        router = object.__new__(RegimeRouter)
        router.h4_times = [4*H, 8*H, 12*H]
        router.h4_adx = [24.999, 25, 19]
        router.h1_times = [4*H, 5*H, 12*H]
        router.h1_adx = [37.999, 38, 39]
        self.assertIsNone(router.strategy_at(4*H-1))
        self.assertEqual(router.strategy_at(4*H), E)
        self.assertIsNone(router.strategy_at(5*H))
        self.assertIsNone(router.strategy_at(8*H-1))
        self.assertEqual(router.strategy_at(8*H), G)
        self.assertIsNone(router.strategy_at(12*H))

    def make_account(self):
        a = object.__new__(RoutedAccount)
        a.phase = 'FUNDED'
        a.cycle = SimpleNamespace(key='M1', reference=25000, target_at=None)
        a.policy_month = 'M1'
        a.floor_armed = a.floor_locked = False
        a.floor_history = []
        a.events = {'FUNDED_MONTH_FLOOR_LOCK': 0}
        a.equity = Mock(side_effect=lambda marks: marks['equity'])

        def flatten(marks, at, reason):
            a.balance = marks['equity'] - 10

        a.flatten = Mock(side_effect=flatten)
        return a

    def test_raised_floor_latches_and_resets_on_month_rollover(self):
        a = self.make_account()
        self.assertFalse(a.account_floor_locked(1, {'equity': 25874}, 25000))
        self.assertEqual(a.monthly_floor(), 24375)
        self.assertFalse(a.account_floor_locked(2, {'equity': 25875}, 25000))
        self.assertEqual(a.monthly_floor(), 25250)
        self.assertTrue(a.account_floor_locked(3, {'equity': 25300}, 25249))
        self.assertTrue(a.account_floor_locked(4, {'equity': 26000}, 26000))
        self.assertEqual(a.flatten.call_count, 1)
        self.assertEqual([e['action'] for e in a.floor_history], ['FLOOR_RAISED', 'FLOOR_LOCK'])
        a.cycle = SimpleNamespace(key='M2', reference=25400, target_at=None)
        self.assertFalse(a.account_floor_locked(5, {'equity': 25400}, 20000))
        self.assertFalse(a.floor_armed)
        self.assertFalse(a.floor_locked)

    def test_existing_target_prevents_a_second_monthly_lock(self):
        a = self.make_account()
        a.cycle.target_at = 1
        self.assertFalse(a.account_floor_locked(2, {'equity': 24300}, 24300))
        a.flatten.assert_not_called()

    def test_lot_snapshot_check_does_not_credit_trading_days(self):
        symbol = 'BTCUSDT'
        lot = dict(filterType='MARKET_LOT_SIZE', minQty='0.001', maxQty='100', stepSize='0.001')
        notional = dict(filterType='MIN_NOTIONAL', notional='50')
        data = dict(end=3*DAY, specs={symbol: dict(filters=[lot, notional])},
                    frames={symbol: {'15m': [dict(t=DAY+12*H, o=75000)]}})
        record = micro_lot_check(data, dict(phase_target_at=0, target_active_days={'0': 3}))
        self.assertEqual(record['days_needed'], 2)
        self.assertEqual(record['credited_days'], 0)
        self.assertTrue(record['snapshot_checks'][0]['clears_snapshot_filters'])
        self.assertFalse(record['snapshot_checks'][1]['clears_snapshot_filters'])


if __name__ == '__main__':
    unittest.main()
