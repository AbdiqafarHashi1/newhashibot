import json
import tempfile
import unittest
from unittest.mock import patch

from config import Config
from managed_positions import ManagedPositions
from test_managed_positions import Client, Cloud


class Cell47Client(Client):
    def __init__(self):
        super().__init__()
        self.close_requests = []
        self.reject_stop = False

    def place_order(self, payload, **kwargs):
        if kwargs != {'managed_stop_only': True}:
            raise AssertionError('Expected the native Cell47 stop-only entry')
        return super().place_order(payload)

    def close_position(self, ticket, volume=None):
        self.close_requests.append((ticket, volume))
        return {'success': True}  # Acceptance alone is not a confirmed exit.

    def modify_position(self, ticket, sl, tp):
        if self.reject_stop:
            self.modified.append((ticket, sl, tp))
            return {'success': False}
        return super().modify_position(ticket, sl, tp)

    def get_market_data(self, *args, **kwargs):
        return {'candles': []}  # Break-even must not depend on a fresh H4 ATR.


class Cell47ManagedTests(unittest.TestCase):
    def setUp(self):
        scope = patch.multiple(Config, DATA_ONLY=False, OWNER_ID='owner',
                               ACCOUNT_ID='account', BRIDGE_ID='bridge',
                               ACCOUNT_NUMBER=123, SERVER='demo-server')
        scope.start()
        self.addCleanup(scope.stop)

    def prepare(self, side='BUY'):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.client, self.cloud = Cell47Client(), Cloud()
        self.directory = directory.name
        self.manager = ManagedPositions(self.client, self.cloud, self.directory)
        stop, target = (90, 115) if side == 'BUY' else (110, 85)
        payload = {
            'certified': True, 'phase_d_intent_id': 'c2-intent', 'quantity': 1,
            'symbol': 'BTCUSD.demo', 'side': side, 'stop_loss': stop,
            'take_profit_1': target, 'take_profit_2': 0,
            'cell47_runner': {'version': 'cell47-c2/v1', 'symbol': 'BTCUSDT'},
            'native_child_orders': [{
                'role': 'ENTRY_TP2', 'symbol': 'BTCUSD.demo', 'side': side,
                'quantity': 1, 'sl': stop, 'tp': 0,
                'client_order_id': 'c2-entry', 'fill_policy': 'IOC',
            }],
        }
        self.assertEqual(self.manager.execute('c2', payload)['lifecycle_event'],
                         'PROTECTION_CONFIRMED')
        self.client.positions[0]['current_price'] = 116 if side == 'BUY' else 84

    def confirm_partial(self):
        self.manager.monitor()
        self.assertEqual(self.client.close_requests, [('1', .5)])
        self.assertEqual(self.client.modified, [])
        self.client.positions[0]['quantity'] = .5
        self.manager.monitor()  # A smaller position without a deal is insufficient.
        self.assertEqual(self.client.modified, [])
        self.assertNotIn('TP1_FILLED', self.cloud.events)
        self.client.deals['1'] = [{'position_id': '1', 'volume': .5, 'is_exit': True}]
        self.manager.monitor()
        self.assertEqual(self.cloud.events[-1], 'TP1_FILLED')
        self.assertEqual(self.client.modified, [])

    def test_confirmed_c2_partial_moves_to_breakeven_after_restart_without_h4(self):
        for side in ('BUY', 'SELL'):
            with self.subTest(side=side):
                self.prepare(side)
                self.confirm_partial()
                self.manager = ManagedPositions(self.client, self.cloud, self.directory)
                self.manager.monitor()
                self.assertEqual(self.client.modified, [('1', 100, 0)])
                self.assertEqual(self.client.positions[0]['sl'], 100)
                self.assertEqual(self.cloud.events[-1], 'BREAKEVEN_CONFIRMED')
                self.manager.monitor()
                self.assertEqual(self.client.close_requests, [('1', .5)])
                self.assertEqual(self.client.modified, [('1', 100, 0)])

    def test_failed_stop_change_retries_without_claiming_breakeven(self):
        self.prepare()
        self.confirm_partial()
        self.client.reject_stop = True
        self.manager.monitor()
        self.assertEqual(self.client.positions[0]['sl'], 90)
        self.assertNotIn('BREAKEVEN_CONFIRMED', self.cloud.events)
        record = json.loads(next(self.manager.directory.glob('*.json')).read_text())
        self.assertFalse(record['legs'][0]['cell47'].get('breakeven_confirmed', False))
        self.client.reject_stop = False
        self.manager = ManagedPositions(self.client, self.cloud, self.directory)
        self.manager.monitor()
        self.assertEqual(self.client.modified, [('1', 100, 0), ('1', 100, 0)])
        self.assertEqual(self.cloud.events[-1], 'BREAKEVEN_CONFIRMED')
        self.assertEqual(self.client.close_requests, [('1', .5)])

    def test_confirming_breakeven_never_loosens_an_already_better_stop(self):
        for side, better_stop in (('BUY', 105), ('SELL', 95)):
            with self.subTest(side=side):
                self.prepare(side)
                self.confirm_partial()
                self.client.positions[0]['sl'] = better_stop
                self.manager.monitor()
                self.assertEqual(self.client.modified, [])
                self.assertEqual(self.client.positions[0]['sl'], better_stop)
                self.assertEqual(self.cloud.events[-1], 'BREAKEVEN_CONFIRMED')


if __name__ == '__main__':
    unittest.main()
