import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch
import mt5_client as module
from mt5_client import MT5Client
from config import Config
from ai_managed_positions import ai_crypto_entry


class NativeConstraintsTests(unittest.TestCase):
    def test_margin_evidence_uses_native_two_sided_margin_and_exact_terminal_identity(self):
        now=datetime.now(timezone.utc).timestamp(); calls=[]
        account=SimpleNamespace(login=123,server='demo-server',currency='USD',leverage=30)
        tick=SimpleNamespace(bid=1.1,ask=1.1001,time=now)
        native=SimpleNamespace(account_info=lambda:account,symbol_info_tick=lambda _:tick,ORDER_TYPE_BUY=0,ORDER_TYPE_SELL=1,
                               order_calc_margin=lambda *args:(calls.append(args) or (36.67 if args[0]==0 else 36.66)))
        client=MT5Client(); client.check_connection=lambda:True; client.get_symbol_info=lambda _:{'broker_symbol':'EURUSD.r','volume_min':.01}
        with patch.object(module,'HAS_MT5',True),patch.object(module,'mt5',native),patch.multiple(Config,ACCOUNT_NUMBER=123,SERVER='demo-server'):
            proof=client.get_symbol_margin_evidence('EURUSD'); self.assertEqual(proof['account_login'],'123'); self.assertEqual(proof['leverage'],30)
            self.assertEqual(proof['buy_margin'],36.67); self.assertEqual(proof['sell_margin'],36.66); self.assertEqual(proof['reference_volume'],.01)
            self.assertEqual(calls,[(0,'EURUSD.r',.01,1.1001),(1,'EURUSD.r',.01,1.1)]); self.assertNotIn('commission_per_lot',proof)
            tick.time=now-61; self.assertIsNone(client.get_symbol_margin_evidence('EURUSD'))
            tick.time=now; account.login=456; self.assertIsNone(client.get_symbol_margin_evidence('EURUSD'))
            account.login=123; native.order_calc_margin=lambda *args:None; self.assertIsNone(client.get_symbol_margin_evidence('EURUSD'))

    def test_ai_entry_native_margin_and_broker_leverage_cannot_be_overridden_by_payload(self):
        sent=[]; account=SimpleNamespace(login=123,server='demo-server',trade_allowed=True,trade_expert=True,leverage=30,margin_free=5,trade_mode=0)
        native=SimpleNamespace(TRADE_ACTION_DEAL=1,ORDER_TYPE_BUY=0,ORDER_TYPE_SELL=1,ORDER_TIME_GTC=0,ORDER_FILLING_IOC=1,ORDER_FILLING_FOK=0,
                               account_info=lambda:account,symbol_info_tick=lambda _:SimpleNamespace(ask=1.1,bid=1.0999),order_calc_margin=lambda *args:10,
                               order_check=lambda _:SimpleNamespace(retcode=0),order_calc_profit=lambda *args:-5,
                               order_send=lambda request:(sent.append(request) or SimpleNamespace(retcode=10009,comment='done',order=42,deal=43,price=1.1,volume=.1)),history_deals_get=lambda **kw:[SimpleNamespace(position_id=42)])
        client=MT5Client(); client.check_connection=lambda:True; client.assert_demo_execution_identity=lambda:None
        client.get_symbol_info=lambda _:{'broker_symbol':'EURUSD.r','volume_min':.1,'volume_max':10,'volume_step':.1,'digits':5,'tick_size':.00001,'fill_policies':['ioc']}
        payload={'symbol':'EURUSD','side':'buy','quantity':.1,'stop_loss':1.09,'take_profit_2':1.12,'fill_policy':'IOC','authorized_risk_amount':6,'ai_managed':True,'leverage':1000}
        with patch.object(module,'HAS_MT5',True),patch.object(module,'mt5',native):
            self.assertEqual(client.place_order(payload)['error_code'],'AI_NATIVE_MARGIN_PREFLIGHT_REJECTED'); self.assertEqual(sent,[])
            account.margin_free=20; native.order_check=lambda _:SimpleNamespace(retcode=10019)
            self.assertEqual(client.place_order(payload)['error_code'],'AI_NATIVE_MARGIN_PREFLIGHT_REJECTED'); self.assertEqual(sent,[])
            native.order_check=lambda _:SimpleNamespace(retcode=0); self.assertTrue(client.place_order(payload)['success'])
            self.assertEqual(account.leverage,30); self.assertNotIn('leverage',sent[0]); self.assertEqual(sent[0]['volume'],.1)
            account.leverage=0; self.assertEqual(client.place_order(payload)['error_code'],'AI_NATIVE_ACCOUNT_CONSTRAINTS_REQUIRED')

    def test_new_worker_uses_explicit_validated_ai_market_instead_of_symbol_guessing(self):
        payload={'certified':True,'execution_plan_id':'plan','ai_market':'crypto','quantity':1,'maximum_holding_seconds':300,'take_profit_1':120,'take_profit_2':120,
                 'native_child_orders':[{'role':'ENTRY_TP2','quantity':1}],
                 'ai_management':{'schema':'ai-execution-management/v1','opportunityId':'11111111-1111-4111-8111-111111111111','planHash':'a'*64,'kind':'FULL_TARGET','tp1Fraction':1,'breakEvenAfterTp1':False,'maxHoldingSeconds':300}}
        self.assertTrue(ai_crypto_entry(payload)); payload['ai_market']='forex'; self.assertFalse(ai_crypto_entry(payload))
        payload['ai_market']=''; self.assertRaises(RuntimeError,ai_crypto_entry,payload)
        self.assertFalse(ai_crypto_entry({'symbol':'AVAXUSD.r','certified':True}))


if __name__=='__main__': unittest.main()
