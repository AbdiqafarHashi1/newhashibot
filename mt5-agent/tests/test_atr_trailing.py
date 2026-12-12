import copy
import json
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from atr_trailing import POLICY, closed_atr, next_stop, validate_policy
from config import Config
from managed_positions import ManagedPositions
import test_managed_positions as fixed


def market(now):
    boundary = int(now//900)*900
    return {'last_update_at':datetime.fromtimestamp(now,timezone.utc).isoformat(),
            'candles':[dict(timeframe='15m',open_time=datetime.fromtimestamp(boundary+(i-15)*900,timezone.utc).isoformat(),
                            open=100,high=102,low=98,close=100) for i in range(16)]}


class TrailingTests(unittest.TestCase):
    def setUp(self):
        fixed.ManagedTests.setUp(self)
        self.payload.update(symbol='XAUUSD',maximum_holding_seconds=86400,trailing_policy=copy.deepcopy(POLICY),take_profit_1=150,take_profit_2=150)
        self.payload['native_child_orders']=[{**self.payload['native_child_orders'][1], 'symbol':'XAUUSD','quantity':1,'tp':150}]
        self.client.get_market_data=lambda *a,**kw:market(18000)

    # Parent tests exercise different fixed-target payloads; run them in their own class.
    def test_trailing_long_restart_observed_stop_and_failed_modify_retry(self):
        with patch('managed_positions.time.time',return_value=18000):self.manager.execute('trail',self.payload)
        self.client.positions[0]['current_price']=119
        with patch('managed_positions.time.time',return_value=18000):self.manager.monitor()
        self.assertEqual(self.client.modified,[])
        self.client.positions[0]['current_price']=125
        with patch('managed_positions.time.time',return_value=18001):self.manager.monitor()
        self.assertEqual(self.client.modified[-1],('1',121,150))
        self.client.positions[0]['current_price']=123
        manager=ManagedPositions(self.client,self.cloud,self.temp.name)
        with patch('managed_positions.time.time',return_value=18002):manager.monitor()
        self.assertEqual(len(self.client.modified),1)
        self.client.positions[0]['current_price']=130
        with patch('managed_positions.time.time',return_value=18003),patch.object(self.client,'modify_position',return_value={'success':False}):manager.monitor()
        self.assertEqual(self.client.positions[0]['sl'],121)
        with patch('managed_positions.time.time',return_value=18004):manager.monitor()
        self.assertEqual(self.client.modified[-1],('1',126,150))
        self.assertEqual(len(self.client.sent),1)

    def test_trailing_short_uses_ask_and_never_loosens(self):
        self.payload.update(side='SELL',stop_loss=110,take_profit_1=50,take_profit_2=50)
        self.payload['native_child_orders'][0].update(side='sell',sl=110,tp=50)
        with patch('managed_positions.time.time',return_value=18000):self.manager.execute('short',self.payload)
        self.client.positions[0]['current_price']=75
        with patch('managed_positions.time.time',return_value=18001):self.manager.monitor()
        self.assertEqual(self.client.modified[-1],('1',79,50))

    def test_missing_feed_keeps_native_protection_and_does_not_claim_trailing(self):
        with patch('managed_positions.time.time',return_value=18000):self.manager.execute('missing',self.payload)
        self.client.positions[0]['current_price']=125
        self.client.get_market_data=lambda *a,**kw:None
        with patch('managed_positions.time.time',return_value=18001):self.manager.monitor()
        self.assertEqual(self.client.modified,[])
        self.assertEqual(self.client.positions[0]['sl'],90)

    def test_policy_tamper_is_rejected_before_submission(self):
        self.payload['trailing_policy']['triggerR']=1
        with self.assertRaisesRegex(RuntimeError,'FROZEN'):self.manager.execute('bad-policy',self.payload)
        self.assertEqual(self.client.sent,[])


class AuthorizedLiveTrailingTests(TrailingTests):
    """Exercise the same complete lifecycle with the existing live permission."""

    def setUp(self):
        super().setUp()
        scope = patch.multiple(Config, ALLOW_LIVE_EXECUTION=True, SERVER='live-server')
        scope.start()
        self.addCleanup(scope.stop)
        self.client.get_account_info = lambda: {
            'login':123, 'server':'live-server', 'environment':'live', 'hedging':True,
        }

    def test_live_permission_and_exact_terminal_scope_remain_required(self):
        with patch.object(Config, 'ALLOW_LIVE_EXECUTION', False):
            with self.assertRaisesRegex(RuntimeError, 'TERMINAL_SCOPE_REQUIRED'):
                self.manager.execute('unapproved-live', self.payload)
        account = self.client.get_account_info()
        for changes in ({'login':999}, {'server':'another-live-server'}, {'environment':'unknown'}):
            with self.subTest(changes=changes), patch.object(self.client, 'get_account_info', return_value={**account, **changes}):
                with self.assertRaisesRegex(RuntimeError, 'TERMINAL_SCOPE_REQUIRED'):
                    self.manager.execute('wrong-terminal', self.payload)
        self.assertEqual(self.client.sent, [])

    def test_live_holding_expiry_survives_restart_and_requires_observed_close(self):
        with patch('managed_positions.time.time', return_value=18000):
            self.manager.execute('live-timeout', self.payload)
        manager = ManagedPositions(self.client, self.cloud, self.temp.name)
        deadline = 18000 + 86400
        with patch('managed_positions.time.time', return_value=deadline-1), patch.object(self.client, 'close_position') as close:
            manager.monitor()
            close.assert_not_called()
        with patch('managed_positions.time.time', return_value=deadline), patch.object(self.client, 'close_position', return_value={'success':True}) as close:
            manager.monitor()
            close.assert_called_once_with('1', volume=None)
            self.assertNotIn('POSITION_CLOSED', self.cloud.events)
        self.client.positions = []
        self.client.deals['1'] = [{'position_id':'1', 'volume':1, 'is_exit':True, 'is_tp_exit':False}]
        with patch('managed_positions.time.time', return_value=deadline+1):
            manager.monitor()
        self.assertEqual(self.cloud.events[-1], 'POSITION_CLOSED')


class AtrInputTests(unittest.TestCase):
    def test_closed_bars_only_no_stale_quote_or_gap(self):
        m=market(18000);m['candles'][-1]['high']=100000
        self.assertEqual(closed_atr(m,18000),4)
        self.assertIsNone(closed_atr(m,18061))
        m=market(18000);m['candles'][0]['open_time']=m['candles'][1]['open_time']
        self.assertIsNone(closed_atr(m,18000))
    def test_frozen_contract_and_directional_math(self):
        validate_policy(copy.deepcopy(POLICY))
        self.assertEqual(next_stop(1,100,10,19.99,90,4,1),90)
        self.assertEqual(next_stop(1,100,10,20,90,4,1),116)
        self.assertEqual(next_stop(-1,100,10,20,110,4,1),84)
        self.assertEqual(next_stop(1,100,10,20,120,4,1),120)


if __name__=='__main__':unittest.main()
