from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from types import SimpleNamespace
from unittest.mock import Mock, patch
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'v2/execution/prop-multi'))

from bybit_api_runner import BybitVenue, bybit_price, bybit_quantity, label_for_environment, order_link
from gui_bridge import choose, command, presets
from mt5_bridge_runner import MAGIC, Mt5Venue, basis_ok, day_anchor, map_symbols, mt5_lots
from runner_common import BinanceMarket, Runner, SYMBOLS, SkipEntry, credit_profit, fmt, read_state

NOW = 1800010810


class Fixtures(TestCase):
    def test_mt5_symbol_mapping_rounds_down_in_contract_units_and_splits(self):
        self.assertEqual(map_symbols('.i')['BTCUSDT'],'BTCUSD.i')
        self.assertEqual(map_symbols(overrides={'ADAUSDT':'ADAusd'})['ADAUSDT'],'ADAusd')
        self.assertEqual(fmt(mt5_lots(25.9,10,.1,.1,20)),'2.5')
        self.assertEqual(fmt(mt5_lots(25.9,10,.1,.1,20,split=True)),'2.4')
        with self.assertRaises(SkipEntry):
            mt5_lots(.5,10,.1,.1,20)
        self.assertTrue(basis_ok(99.9,100.1,100))
        self.assertFalse(basis_ok(99.6,100.1,100))
        before = NOW//86400*86400
        self.assertEqual(day_anchor(before+299),before-86400+300)
        self.assertEqual(day_anchor(before+300),before+300)

    def test_bybit_qty_tick_and_demo_testnet_identity(self):
        self.assertEqual(fmt(bybit_quantity('3.57','.01','.01','50',split=True)),'3.56')
        self.assertEqual(fmt(bybit_price('99.813','0.05','long')),'99.85')
        self.assertEqual(fmt(bybit_price('99.813','0.05','short')),'99.80')
        with self.assertRaises(SkipEntry):
            bybit_quantity('.005','.01','.01','50')
        self.assertEqual(label_for_environment('demo'),(True,False))
        self.assertEqual(label_for_environment('testnet'),(False,True))
        self.assertEqual(label_for_environment('live'),(False,False))
        self.assertAlmostEqual(credit_profit(25000,.05,[900,200,-100]),600)

    def test_feed_validates_closed_hours_after_paged_warmup(self):
        calls=[]
        now=NOW//3600*3600+5
        def public(host,path,query=None):
            if path.endswith('/time'):
                return {'serverTime':(now+3600)*1000}
            calls.append((query['symbol'],query['limit']))
            return [[at,'100','101','99','100','42',at+3599999]
                    for at in range(query['startTime'],query['endTime'],3600000)]
        feeder=BinanceMarket(1800,public)
        result=feeder.hour(now)
        self.assertEqual(set(result),set(SYMBOLS))
        self.assertEqual(len(calls),20)
        self.assertEqual(result['BTCUSDT'][-1]['t'],now-3605)
        self.assertIs(feeder.hour(now+1),result)
        feeder.hour(now+3600)
        self.assertEqual(set(calls[-10:]),{(s,1) for s in SYMBOLS})

    def test_gui_preset_selection_is_atomic_and_enforces_transport_and_stage(self):
        with TemporaryDirectory() as scratch:
            state=Path(scratch)
            self.assertEqual(set(presets()),{'BRIGHT_2STEP','CFT_2STEP','HYRO_BYBIT_2STEP','BREAKOUT_1STEP_MANUAL'})
            choose(state,'CFT_2STEP','PHASE_1','mt5')
            choose(state,'BRIGHT_2STEP','PHASE_2','mt5')
            with self.assertRaisesRegex(ValueError,'does not belong'):
                choose(state,'HYRO_BYBIT_2STEP','PHASE_1','mt5')
            self.assertEqual(read_state(state/'selection.json')['firm_profile'],'BRIGHT_2STEP')
            with self.assertRaises(ValueError):
                choose(state,'BREAKOUT_1STEP_MANUAL','PHASE_2','manual')

    def test_mt5_entry_payload_has_contract_lots_and_native_stop(self):
        venue = Mt5Venue.__new__(Mt5Venue)
        venue.api = SimpleNamespace(TRADE_ACTION_DEAL=1, ORDER_TYPE_BUY=0)
        venue.mapping = map_symbols('.i')
        venue.config = {}
        venue.positions = Mock(return_value={})
        venue.filling = Mock(return_value=0)
        venue.info = Mock(return_value=SimpleNamespace(trade_tick_size=.05,point=.01,
            trade_stops_level=10,trade_contract_size=10,volume_step=.1,volume_min=.1,volume_max=10))
        venue.tick = Mock(return_value=SimpleNamespace(bid=99.9,ask=100.0))
        venue.transmit = Mock()
        market = Mock()
        market.mark.return_value=100.
        draft = dict(symbol='BTCUSDT',venue_symbol='BTCUSD.i',side='long',action='ENTRY',
                     stop_loss=98.02,estimated_fill=100.,quantity=25.9,id='entry-a',
                     exit_policy=dict(target_fraction=.5,target_r=1.5))
        venue.execute(draft,market)
        payload = venue.transmit.call_args.args[0]
        self.assertEqual((payload['volume'],payload['sl'],payload['tp'],payload['magic']),(2.4,98.05,0.,MAGIC))
        market.mark.return_value=98.
        with self.assertRaises(SkipEntry):
            venue.execute(draft,market)
        self.assertEqual(venue.transmit.call_count,1)

    def test_bybit_c2_reduce_only_is_armed_and_be_requires_completed_tp(self):
        api = Mock()
        api.place_order.return_value = dict(retCode=0,result={})
        venue = BybitVenue({'environment':'demo'},client=api)
        venue.instrument = Mock(return_value=dict(step='.01',minimum='.01',maximum='10',tick='.05',min_notional='0'))
        pos = dict(position_id='p',side='long',venue_symbol='BTCUSDT',quantity=2.,entry_price=100.,stop_loss=98.)
        venue.positions = Mock(return_value={'BTCUSDT':pos})
        record = dict(id='p',entry=100.,initial_stop=98.,initial_qty=2.,intent=dict(id='entry-a',symbol='BTCUSDT'))
        target = venue.next_protection(pos,record,{})
        self.assertEqual(target['action'],'TP1_ARM')
        venue.execute(target,None)
        submitted = api.place_order.call_args.kwargs
        self.assertTrue(submitted['reduceOnly'])
        self.assertEqual((float(submitted['qty']),float(submitted['price'])),(1.,103.))
        venue.order_evidence = Mock(return_value=dict(orderLinkId=order_link(target),orderStatus='PartiallyFilled',
                                                      reduceOnly=True,cumExecQty='.25',qty='1'))
        pos['quantity']=1.75
        self.assertFalse(venue.tp1_filled(pos,record))
        self.assertIsNone(venue.next_protection(pos,record,{target['id']:{}}))
        venue.order_evidence.return_value.update(orderStatus='Filled',cumExecQty='1')
        pos['quantity']=1.
        be = venue.next_protection(pos,record,{target['id']:{}})
        self.assertEqual((be['action'],be['stop_loss']),('REPLACE_STOP',100.))

    def test_uncertain_mutation_is_never_resent_or_acknowledged_early(self):
        with TemporaryDirectory() as scratch:
            adapter=Mock()
            runner=Runner(adapter,{'starting_balance':25000},Path(scratch),submit=True)
            runner.now=lambda:NOW
            runner.bind({'account_id':'verified','environment':'DEMO'})
            draft=dict(id='p1',action='ENTRY',symbol='BTCUSDT',as_of=NOW)
            adapter.execute.side_effect=RuntimeError('uncertain')
            with self.assertRaises(RuntimeError):
                runner.send(draft)
            state=read_state(runner.journal_path)
            self.assertEqual(state['actions']['p1']['status'],'sent')
            self.assertEqual(state['acks'],[])
            runner.book=state
            self.assertTrue(runner.resolve({}))
            self.assertFalse(runner.send(draft))
            self.assertEqual(adapter.execute.call_count,1)
            adapter.owns.return_value=True
            self.assertFalse(runner.resolve({'BTCUSDT':{'stop_loss':98.}}))
            self.assertEqual(read_state(runner.journal_path)['acks'],['p1'])

    def test_dry_run_never_calls_provider_execution_and_live_binding_fails_closed(self):
        with TemporaryDirectory() as scratch:
            adapter=Mock()
            runner=Runner(adapter,{'starting_balance':25000},Path(scratch))
            runner.now=lambda:NOW
            with self.assertRaisesRegex(ValueError,'explicit live'):
                runner.bind({'account_id':'verified','environment':'LIVE'})
            runner.bind({'account_id':'verified','environment':'DEMO'})
            runner.send(dict(id='p1',action='ENTRY',symbol='BTCUSDT',as_of=NOW))
            adapter.execute.assert_not_called()
            self.assertEqual(read_state(runner.journal_path)['acks'],['p1'])

    def test_running_lane_stages_gui_change_until_managed_inventory_and_cursor_clear(self):
        class Venue:
            name = 'mt5'
            current = {}
            def account(self):
                return dict(account_id='demo-a',environment='DEMO',equity=25000.,balance=25000.)
            def positions(self):
                return self.current
            def pending(self):
                return 0
            def snapshot_inputs(self, account,profile,stage,now,book):
                return dict(day_open_at=now//86400*86400,day_open_balance=25000.,day_open_equity=25000.,
                            booked_month_profit=0.,gross_notional=0.,provider_contract='BRIGHT_2STEP_CURRENT',
                            provider_profitable_days=0)
            def closed(self, record):
                return dict(position_id=record['id'],closed_at=NOW+2,net=3.)
        with TemporaryDirectory() as scratch:
            path = Path(scratch)
            choose(path,'CFT_2STEP','PHASE_1','mt5')
            venue = Venue()
            feed = Mock(boundary=0,frames=None)
            runner = Runner(venue,{'starting_balance':25000},path,feed=feed)
            at = NOW
            runner.now = lambda:at
            runner.tick()
            self.assertEqual(read_state(runner.planner_path)['firm_profile'],'CFT_2STEP')
            journal = read_state(runner.journal_path)
            journal['positions']['BTCUSDT']=dict(id='p',started=NOW,initial_qty=1.,entry=100.,initial_stop=98.,
                      favorable=101.,intent=dict(side='long',strategy='C1_FVG',exit_policy={'target_fraction':1.}))
            runner.book=journal
            runner.save()
            venue.current={'BTCUSDT':dict(position_id='p',venue_symbol='BTCUSD',side='long',quantity=1.,
                                         mark=101.,stop_loss=98.)}
            choose(path,'BRIGHT_2STEP','PHASE_1','mt5')
            at = NOW+1
            runner.tick()
            self.assertEqual(read_state(runner.planner_path)['firm_profile'],'CFT_2STEP')
            venue.current = {}
            at = NOW+2
            runner.tick()
            self.assertEqual(read_state(runner.planner_path)['closed_sequence'],1)
            at = NOW+3
            runner.tick()
            self.assertEqual(read_state(runner.planner_path)['firm_profile'],'BRIGHT_2STEP')
            self.assertEqual(read_state(runner.planner_path)['revision'],2)
