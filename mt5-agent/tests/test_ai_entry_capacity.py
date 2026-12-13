import copy
import unittest
from unittest.mock import patch
from ai_entry_capacity import assert_ai_entry_capacity
from config import Config


class NativeCapacityTests(unittest.TestCase):
    def setUp(self):
        self.scope=patch.multiple(Config,OWNER_ID='owner',ACCOUNT_ID='native')
        self.scope.start();self.addCleanup(self.scope.stop)
        self.payload={'execution_plan_id':'plan','phase_d_decision_id':'decision','execution_account_id':'account','symbol':'EURUSD',
                      'ai_management':{'kind':'TP1_THEN_RUNNER'},'native_child_orders':[{},{}],
                      'ai_capacity':{'schema':'ai-native-entry-capacity/v1','accountId':'account','customerId':'owner','nativeAccountId':'native',
                        'provider':'MT5_PROP','providerSymbol':'EURUSD','executionPlanId':'plan','decisionId':'decision',
                        'maximumPositions':2,'reservedPhysicalPositions':0,'physicalPositionsRequired':2,'expectedPositions':[],
                        'issuedAt':'2030-01-01T00:00:00Z','expiresAt':'2030-01-01T00:00:30Z'}}
        self.now=1893456001

    def test_split_and_full_target_use_actual_native_slots(self):
        assert_ai_entry_capacity(self.payload,[],[],self.now)
        one={'ticket':'p1','symbol':'GBPUSD','side':'buy','quantity':.1,'entry_price':1.2,'sl':1.1}
        with self.assertRaisesRegex(RuntimeError,'PHYSICAL_POSITION_CAPACITY'):
            assert_ai_entry_capacity(self.payload,[one],[],self.now)
        p=copy.deepcopy(self.payload);p['ai_management']['kind']='FULL_TARGET';p['native_child_orders']=[{}]
        p['ai_capacity'].update(physicalPositionsRequired=1,expectedPositions=[{'ticket_or_id':'p1','symbol':'GBPUSD','side':'BUY','quantity':.1,'entry_price':1.2,'stop_loss':1.1}])
        assert_ai_entry_capacity(p,[one],[],self.now)

    def test_pending_reservation_and_manual_order_cannot_cross_capacity(self):
        p=copy.deepcopy(self.payload);p['ai_capacity']['reservedPhysicalPositions']=1
        with self.assertRaisesRegex(RuntimeError,'PHYSICAL_POSITION_CAPACITY'):
            assert_ai_entry_capacity(p,[],[],self.now)
        with self.assertRaisesRegex(RuntimeError,'INVENTORY_REQUIRED'):
            assert_ai_entry_capacity(self.payload,[],[{'ticket':'manual-order'}],self.now)

    def test_changed_foreign_expired_missing_inventory_never_sends(self):
        for change in [{'customerId':'other'},{'nativeAccountId':'other'},{'decisionId':'other'},{'expiresAt':'2030-01-01T00:00:01Z'}]:
            p=copy.deepcopy(self.payload);p['ai_capacity'].update(change)
            with self.assertRaises(RuntimeError):assert_ai_entry_capacity(p,[],[],self.now)
        p=copy.deepcopy(self.payload);del p['ai_capacity']
        with self.assertRaises(RuntimeError):assert_ai_entry_capacity(p,[],[],self.now)
        with self.assertRaises(RuntimeError):assert_ai_entry_capacity(self.payload,None,[],self.now)

    def test_non_entry_management_does_not_require_a_free_position_slot(self):
        assert_ai_entry_capacity({'operation':'MODIFY_PROTECTION'},None,None,self.now)


if __name__ == '__main__': unittest.main()
