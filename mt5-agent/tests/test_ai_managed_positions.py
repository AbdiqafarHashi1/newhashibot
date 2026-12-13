import copy
import json
import tempfile
import unittest
from unittest.mock import patch
from config import Config
from managed_positions import ManagedPositions


class NativeClient:
    def __init__(self):
        self.positions = []; self.sent = []; self.modified = []; self.closed = []; self.deals = {}; self.orders = {}
        self.hedging = True; self.partial = None; self.lost_entry = False; self.lost_close = False; self.modify_readback = True

    def get_account_info(self):
        return {'login':123,'server':'demo-server','environment':'demo','hedging':self.hedging}

    def get_symbol_info(self, symbol):
        return {'broker_symbol':symbol,'volume_min':.1,'volume_max':100,'volume_step':.1,'tick_size':.1,'digits':2}

    def normalize_volume(self, volume, *args): return round(volume, 1)
    def get_positions(self): return copy.deepcopy(self.positions)
    def get_orders(self): return []
    def get_history(self): return [copy.deepcopy(d) for rows in self.deals.values() for d in rows]
    def position_deals(self, ticket): return copy.deepcopy(self.deals.get(str(ticket), []))
    def managed_order_status(self, ticket): return copy.deepcopy(self.orders.get(ticket))

    def place_order(self, payload):
        self.sent.append(copy.deepcopy(payload)); ticket = str(len(self.sent)); quantity = self.partial or payload['volume']
        self.positions.append({'ticket':ticket,'identifier':ticket,'comment':payload['comment'],'symbol':payload['symbol'],'side':payload['side'],
                               'quantity':quantity,'entry_price':100,'current_price':105,'sl':payload['sl'],'tp':payload['tp'],'time':1000})
        self.deals[ticket] = [{'ticket':'entry-'+ticket,'position_id':ticket,'entry':0,'type':0,'symbol':payload['symbol'],'comment':payload['comment'],
                               'volume':quantity,'price':100,'time':1000,'is_exit':False,'is_tp_exit':False}]
        if self.lost_entry: raise RuntimeError('ACK_LOST')
        return {'success':True,'executed_volume':quantity,'provider_order_id':'entry-'+ticket}

    def modify_position(self, ticket, sl, tp):
        self.modified.append((ticket, sl, tp))
        if self.modify_readback:
            next(p for p in self.positions if p['ticket']==ticket).update(sl=sl, tp=tp)
        return {'success':True,'retcode':10009}

    def close_position(self, ticket, volume=None, *, close_comment=''):
        self.closed.append((ticket, volume, close_comment)); order = 'close-'+str(len(self.closed))
        self.orders[order]={'position_id':ticket,'symbol':'EURUSD','comment':close_comment,'terminal':False}
        if self.lost_close: raise RuntimeError('ACK_LOST')
        return {'success':True,'provider_order_id':order,'retcode':10009}

    def fill(self, ticket, volume=None, tp=False):
        position = next(p for p in self.positions if p['ticket']==ticket); quantity = position['quantity'] if volume is None else volume
        self.deals[ticket].append({'ticket':'exit-'+ticket+'-'+str(len(self.deals[ticket])),'position_id':ticket,'volume':quantity,
                                   'price':position['tp'] if tp else position['current_price'],'time':1301,'is_exit':True,'is_tp_exit':tp})
        position['quantity'] -= quantity
        if position['quantity'] < 1e-8: self.positions.remove(position)


class Cloud:
    def __init__(self): self.results=[]; self.accept=True
    def ack_command(self, command_id, *args, result_data=None):
        self.results.append(copy.deepcopy(result_data)); return self.accept


class AiManagementTests(unittest.TestCase):
    def setUp(self):
        self.scope=patch.multiple(Config,DATA_ONLY=False,OWNER_ID='owner',ACCOUNT_ID='account',BRIDGE_ID='bridge',ACCOUNT_NUMBER=123,SERVER='demo-server')
        self.scope.start(); self.addCleanup(self.scope.stop)
        self.temp=tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.client=NativeClient(); self.cloud=Cloud(); self.manager=ManagedPositions(self.client,self.cloud,self.temp.name)
        self.payload={'certified':True,'phase_d_intent_id':'intent','execution_plan_id':'ai-plan','ai_market':'forex','quantity':1,'symbol':'EURUSD','side':'BUY','stop_loss':90,'take_profit_1':110,'take_profit_2':120,'maximum_holding_seconds':300,
                      'ai_management':{'schema':'ai-execution-management/v1','opportunityId':'11111111-1111-4111-8111-111111111111','planHash':'a'*64,'kind':'TP1_THEN_RUNNER','tp1Fraction':.5,'breakEvenAfterTp1':True,'maxHoldingSeconds':300},
                      'native_child_orders':[{'role':'ENTRY_TP1','symbol':'EURUSD','side':'buy','quantity':.5,'sl':90,'tp':110,'client_order_id':'leg1','fill_policy':'IOC'},
                                             {'role':'ENTRY_TP2','symbol':'EURUSD','side':'buy','quantity':.5,'sl':90,'tp':120,'client_order_id':'leg2','fill_policy':'IOC'}]}
        self.payload.update(phase_d_decision_id='decision',execution_account_id='connected-account',ai_capacity={
            'schema':'ai-native-entry-capacity/v1','accountId':'connected-account','customerId':'owner','nativeAccountId':'account','provider':'MT5_PERSONAL',
            'executionPlanId':'ai-plan','decisionId':'decision','providerSymbol':'EURUSD','maximumPositions':2,'reservedPhysicalPositions':0,
            'physicalPositionsRequired':2,'expectedPositions':[],'issuedAt':'1970-01-01T00:16:40Z','expiresAt':'1970-01-01T00:17:10Z'})

    def full(self):
        self.payload['take_profit_1']=120
        self.payload['ai_management'].update(kind='FULL_TARGET',tp1Fraction=1,breakEvenAfterTp1=False)
        self.payload['native_child_orders']=[{**self.payload['native_child_orders'][1],'quantity':1}]
        self.payload['ai_capacity']['physicalPositionsRequired']=1

    def execute(self):
        with patch('managed_positions.time.time',return_value=1000): return self.manager.execute('command',self.payload)

    def monitor(self, now=1001):
        with patch('ai_managed_positions.time.time',return_value=now): self.manager.monitor()

    def record(self): return json.loads(next(self.manager.directory.glob('*.json')).read_text())

    def test_full_target_netting_is_one_protected_position_and_one_truthful_full_close(self):
        self.full(); self.client.hedging=False
        result=self.execute(); self.assertEqual(result['lifecycle_event'],'PROTECTION_CONFIRMED'); self.assertEqual(len(self.client.sent),1)
        self.assertTrue(self.client.sent[0]['ai_managed']); self.assertEqual(result['ai_management'],self.payload['ai_management'])
        self.client.fill('1',tp=True); self.monitor()
        self.assertEqual(self.cloud.results[-1]['lifecycle_event'],'POSITION_CLOSED')
        self.assertEqual(self.cloud.results[-1]['management']['reason'],'FULL_TARGET')
        self.assertNotIn('tp1_fill',self.cloud.results[-1]['management_receipts']); self.assertEqual(self.client.modified,[])

    def test_only_actual_complete_tp1_deals_trigger_source_authorized_breakeven(self):
        self.execute(); self.client.positions[0]['current_price']=115; self.monitor(); self.assertEqual(self.client.modified,[])
        self.client.fill('1',tp=True); self.client.positions[0]['current_price']=115; self.monitor()
        self.assertEqual(self.client.modified,[('2',100,120)])
        receipt=self.cloud.results[-1]['management_receipts']; self.assertEqual(receipt['tp1_fill']['state'],'VERIFIED'); self.assertEqual(receipt['be:2']['state'],'VERIFIED')
        self.assertEqual(self.cloud.results[-1]['ai_management']['planHash'],'a'*64)
        self.manager=ManagedPositions(self.client,self.cloud,self.temp.name); self.monitor(); self.assertEqual(len(self.client.modified),1)

    def test_runner_without_breakeven_never_adopts_legacy_profit_lock_or_trail(self):
        self.payload['ai_management']['breakEvenAfterTp1']=False; self.execute(); self.client.fill('1',tp=True)
        self.client.positions[0]['current_price']=119; self.monitor(); self.assertEqual(self.client.modified,[]); self.assertEqual(self.client.positions[0]['sl'],90)
        self.client.fill('2',tp=True); self.monitor(); self.assertEqual(self.cloud.results[-1]['lifecycle_event'],'TP2_FILLED')

    def test_exact_horizon_closes_owned_tickets_once_and_waits_for_native_exit_receipts(self):
        self.execute(); self.monitor(1299); self.assertEqual(self.client.closed,[])
        self.monitor(1300); self.assertEqual([(t,q) for t,q,_ in self.client.closed],[('1',.5),('2',.5)])
        self.manager=ManagedPositions(self.client,self.cloud,self.temp.name); self.monitor(1306); self.assertEqual(len(self.client.closed),2)
        self.assertFalse(self.record()['completed']); self.client.fill('1'); self.client.fill('2'); self.monitor(1307)
        self.assertTrue(self.record()['completed']); self.assertEqual(self.cloud.results[-1]['management']['reason'],'MAXIMUM_HOLD')
        self.assertEqual(len(self.cloud.results[-1]['management_receipts']['close_fills']['deals']),2)

    def test_unknown_close_ack_is_not_replayed_and_native_flat_still_requires_receipts(self):
        self.full(); self.execute(); self.client.lost_close=True; self.monitor(1300); self.monitor(1310)
        self.assertEqual(len(self.client.closed),1); self.assertFalse(self.record()['completed'])
        position=self.client.positions.pop(); self.monitor(1311); self.assertEqual(self.cloud.results[-1]['lifecycle_event'],'RECONCILIATION_STARTED')
        self.client.positions.append(position); self.client.fill('1'); self.monitor(1312); self.assertTrue(self.record()['completed'])

    def test_partial_native_close_retries_only_reconciled_terminal_remainder(self):
        self.full(); self.execute(); self.monitor(1300); self.client.fill('1',.4)
        self.monitor(1306); self.assertEqual(len(self.client.closed),1)
        self.client.orders['close-1']['terminal']=True; self.monitor(1307)
        self.assertEqual(len(self.client.closed),2); self.assertAlmostEqual(self.client.closed[-1][1],.6)
        self.client.fill('1'); self.monitor(1308); self.assertTrue(self.record()['completed'])

    def test_partial_entry_retains_attached_stop_and_closes_only_actual_fill(self):
        self.client.partial=.3; result=self.execute(); self.assertEqual(result['lifecycle_event'],'PARTIAL_FILL'); self.assertEqual(len(self.client.sent),1)
        self.monitor(); self.assertEqual([(t,q) for t,q,_ in self.client.closed],[('1',.3)])
        self.assertEqual(self.client.positions[0]['sl'],90); self.client.fill('1'); self.monitor(1302)
        self.assertTrue(self.record()['completed']); self.assertEqual(self.cloud.results[-1]['management']['reason'],'PARTIAL_ENTRY')

    def test_lost_entry_ack_recovers_actual_native_fill_without_second_entry(self):
        self.full(); self.client.lost_entry=True
        with self.assertRaisesRegex(RuntimeError,'ACK_LOST'): self.execute()
        self.manager=ManagedPositions(self.client,self.cloud,self.temp.name); self.monitor()
        self.assertEqual(len(self.client.sent),1); self.assertEqual(self.record()['legs'][0]['filled_quantity'],1)
        self.assertEqual(self.cloud.results[-1]['lifecycle_event'],'PROTECTION_CONFIRMED')

    def test_missing_protection_is_repaired_atomically_and_unconfirmed_repair_safety_closes(self):
        self.full(); self.execute(); self.client.positions[0]['sl']=None; self.client.modify_readback=False
        self.monitor(1001); self.assertEqual(self.cloud.results[-1]['lifecycle_event'],'PROTECTION_MISSING'); self.assertEqual(self.client.closed,[])
        self.monitor(1032); self.assertEqual(len(self.client.closed),1); self.assertEqual(self.record()['management']['reason'],'PROTECTION_FAILURE')

    def test_invalid_fraction_horizon_levels_or_legacy_trailing_cannot_send(self):
        for mutation in ('fraction','horizon','trailing','grid'):
            payload=copy.deepcopy(self.payload)
            if mutation=='fraction': payload['ai_management']['tp1Fraction']=.4
            if mutation=='horizon': payload['maximum_holding_seconds']=600
            if mutation=='trailing': payload['trailing_policy']={}
            if mutation=='grid': payload['stop_loss']=payload['native_child_orders'][0]['sl']=payload['native_child_orders'][1]['sl']=90.01
            with self.assertRaises(RuntimeError): self.manager.execute(mutation,payload)
        self.assertEqual(self.client.sent,[])

    def test_receipt_publish_retries_after_restart_without_repeating_provider_actions(self):
        self.full(); self.execute(); self.client.fill('1',tp=True); self.cloud.accept=False; self.monitor()
        self.assertNotIn('reported_ai_receipt',self.record()); self.cloud.accept=True
        self.manager=ManagedPositions(self.client,self.cloud,self.temp.name); self.monitor(); self.assertIn('reported_ai_receipt',self.record())
        count=len(self.cloud.results); self.monitor(); self.assertEqual(len(self.cloud.results),count); self.assertEqual(len(self.client.sent),1)

    def test_two_target_netting_and_external_same_symbol_exposure_reject_before_entry(self):
        self.client.hedging=False
        with self.assertRaisesRegex(RuntimeError,'HEDGING'): self.execute()
        self.full(); self.client.positions=[{'symbol':'EURUSD'}]
        with self.assertRaisesRegex(RuntimeError,'SYMBOL_ALREADY_EXPOSED'): self.execute()
        self.assertEqual(self.client.sent,[])

    def test_expired_capacity_after_slow_history_sends_no_child(self):
        clock=[1000]
        def history():
            clock[0]=1031
            return []
        self.client.get_history=history
        with patch('managed_positions.time.time',side_effect=lambda:clock[0]):
            with self.assertRaisesRegex(RuntimeError,'CAPACITY_RECEIPT_EXPIRED'):
                self.manager.execute('command',self.payload)
        self.assertEqual(self.client.sent,[])

    def test_expiry_after_first_child_preserves_protection_and_never_sends_second_child(self):
        clock=[1000];place=self.client.place_order
        def delayed(payload):
            result=place(payload);clock[0]=1031;return result
        self.client.place_order=delayed
        with patch('managed_positions.time.time',side_effect=lambda:clock[0]):
            result=self.manager.execute('command',self.payload)
        self.assertEqual(result['lifecycle_event'],'PARTIAL_FILL');self.assertEqual(len(self.client.sent),1)
        self.assertEqual(result['error_code'],'MT5_AI_CAPACITY_RECEIPT_EXPIRED');self.assertEqual(self.client.positions[0]['sl'],90)
        self.monitor(1032)
        self.assertEqual(len(self.client.sent),1);self.assertEqual([(ticket,quantity) for ticket,quantity,_ in self.client.closed],[('1',.5)])


if __name__=='__main__': unittest.main()
