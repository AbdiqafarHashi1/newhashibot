import unittest
from unittest.mock import MagicMock, patch
from config import Config
from cloud_client import CloudClient
from main import MT5AgentDaemon
from runtime_cadence import CommandPollCadence

class RuntimeResilienceTests(unittest.TestCase):
    def test_snapshot_failure_does_not_terminate_the_data_or_command_stage(self):
        stages=[]
        def failed():
            stages.append('snapshot')
            raise RuntimeError('provider read unavailable')
        self.assertFalse(MT5AgentDaemon._run_stage('snapshot',failed))
        self.assertTrue(MT5AgentDaemon._run_stage('market_data',lambda: stages.append('data') or True))
        self.assertTrue(MT5AgentDaemon._run_stage('commands',lambda: stages.append('commands') or True))
        self.assertEqual(stages,['snapshot','data','commands'])

    def test_data_only_rejects_mutations_even_when_execution_context_is_supplied(self):
        from command_processor import CommandProcessor
        from config import Config
        from unittest.mock import MagicMock,patch
        cloud,terminal=MagicMock(),MagicMock()
        cloud.poll_commands.return_value=[{'id':'command','account_id':'owner-account','operation':'OPEN_POSITION','payload':{},'execution_context':{}}]
        with patch.object(Config,'DATA_ONLY',True),patch.object(Config,'ACCOUNT_ID','owner-account'):
            CommandProcessor(cloud,terminal).process_pending_commands()
        terminal.place_order.assert_not_called()
        self.assertEqual(cloud.ack_command.call_args.args[2],'DATA_ONLY_COMMAND_FORBIDDEN')

    def test_live_quotes_require_explicit_read_only_mode_and_investor_credentials(self):
        from config import Config
        from unittest.mock import MagicMock,patch
        daemon=MT5AgentDaemon.__new__(MT5AgentDaemon)
        daemon.mt5_client=MagicMock();daemon.mt5_client.connect.return_value=True
        daemon.mt5_client.verify_connection.return_value={'ok':True,'account':{'environment':'live'}}
        daemon.credential_capability='investor'
        with patch.object(Config,'DATA_ONLY',True),patch.object(Config,'CUSTOMER_PAIRING_CODE',''):
            self.assertTrue(daemon.connect_mt5())
        with patch.object(Config,'DATA_ONLY',False):
            self.assertFalse(daemon.connect_mt5())
        daemon.credential_capability='master'
        with patch.object(Config,'DATA_ONLY',True):
            self.assertFalse(daemon.connect_mt5())

    def test_live_master_can_connect_for_reporting_without_enabling_mutations(self):
        from config import Config
        from unittest.mock import MagicMock, patch
        daemon=MT5AgentDaemon.__new__(MT5AgentDaemon)
        daemon.mt5_client=MagicMock();daemon.mt5_client.connect.return_value=True
        daemon.mt5_client.verify_connection.return_value={'ok':True,'account':{'environment':'live'}}
        daemon.credential_capability='master'
        with patch.object(Config,'DATA_ONLY',False),patch.object(Config,'ALLOW_LIVE_EXECUTION',False),patch.object(Config,'CUSTOMER_PAIRING_CODE',''):
            self.assertTrue(daemon.connect_mt5())
        daemon.mt5_client.place_order.assert_not_called()

    def test_gold_turbo_starts_only_with_observed_environment_and_explicit_live_opt_in(self):
        from config import Config
        from unittest.mock import MagicMock,patch
        daemon=MT5AgentDaemon.__new__(MT5AgentDaemon)
        daemon.mt5_client=MagicMock();daemon.mt5_client.connect.return_value=True
        daemon.mt5_client.verify_connection.return_value={'ok':True,'account':{'environment':'live'}}
        daemon.credential_capability='master';daemon._start_gold_turbo=MagicMock()
        with patch.multiple(Config,DATA_ONLY=False,ALLOW_LIVE_EXECUTION=False,CUSTOMER_PAIRING_CODE='',GOLD_TURBO_ENABLED=True):
            self.assertTrue(daemon.connect_mt5());daemon._start_gold_turbo.assert_not_called()
            with patch.object(Config,'ALLOW_LIVE_EXECUTION',True):
                self.assertTrue(daemon.connect_mt5());daemon._start_gold_turbo.assert_called_once_with('live')
            daemon._start_gold_turbo.reset_mock()
            daemon.mt5_client.verify_connection.return_value={'ok':True,'account':{'environment':'demo'}}
            self.assertTrue(daemon.connect_mt5());daemon._start_gold_turbo.assert_called_once_with('demo')


class RuntimeCadenceTests(unittest.TestCase):
    def setUp(self):
        self.now = 0.0
        self.clock = patch('main.time.monotonic', lambda: self.now)
        self.clock.start(); self.addCleanup(self.clock.stop)
        self.config = patch.multiple(Config, DATA_ONLY=False, ALLOW_LIVE_EXECUTION=False,
            POLL_INTERVAL_SECONDS=1, IDLE_POLL_MAX_INTERVAL_SECONDS=5, PROTECTION_INTERVAL_SECONDS=1,
            HEARTBEAT_INTERVAL_SECONDS=10, STATE_SYNC_INTERVAL_SECONDS=5,
            STATE_SYNC_MAX_INTERVAL_SECONDS=20, SYMBOL_SYNC_INTERVAL_SECONDS=30, MARKET_DATA_INTERVAL_SECONDS=30)
        self.config.start(); self.addCleanup(self.config.stop)
        self.events = []
        self.daemon = MT5AgentDaemon.__new__(MT5AgentDaemon)
        d = self.daemon
        d.mt5_client = MagicMock()
        d.mt5_client.get_account_info.return_value = {'login':123, 'environment':'demo'}
        d.mt5_client.get_positions.return_value = []
        d.mt5_client.get_orders.return_value = []
        d.command_processor = MagicMock()
        d.command_processor.process_pending_commands.side_effect = lambda: self.record('commands') or 0
        d.command_processor.managed_positions.monitor.side_effect = lambda: self.record('protection')
        d.command_processor.managed_positions.has_pending_management.return_value = False
        d.heartbeat_mgr = MagicMock()
        d.heartbeat_mgr.send_heartbeat.side_effect = lambda: self.record('heartbeat') or True
        d.state_sync_mgr = MagicMock()
        d.state_sync_mgr.sync_account_state.side_effect = lambda: self.record('snapshot') or True
        d.symbol_sync_mgr = MagicMock()
        d.market_data_publisher = MagicMock()
        d.gold_turbo = None
        d.command_cadence = CommandPollCadence(1, 5)
        d.verified_idle = False
        d.last_protection = d.last_heartbeat = d.last_state_sync = d.last_symbol_sync = d.last_market_data = float('-inf')

    def record(self, kind):
        self.events.append((kind, self.now))

    def tick(self, now):
        self.now = now
        self.daemon._run_connected_tick()

    def times(self, kind):
        return [at for event, at in self.events if event == kind]

    def test_idle_backoff_preserves_local_protection_heartbeat_and_observation_cadences(self):
        for now in range(31):
            self.tick(now)
        self.assertEqual(self.times('commands'), [0, 2, 6, 11, 16, 21, 26])
        self.assertEqual(self.times('protection'), list(range(31)))
        self.assertEqual(self.times('heartbeat'), [0, 10, 20, 30])
        self.assertEqual(self.times('snapshot'), list(range(0, 31, 5)))

    def test_native_activity_resets_idle_polling_without_waiting_for_the_idle_deadline(self):
        for source in ('positions', 'orders', 'journal', 'unknown', 'local_turbo'):
            with self.subTest(source=source):
                d = self.daemon
                d.command_cadence.reset(); d.last_protection = float('-inf')
                d.mt5_client.get_positions.return_value = []
                d.mt5_client.get_orders.return_value = []
                d.command_processor.managed_positions.has_pending_management.return_value = False
                d.gold_turbo = None
                self.events.clear()
                self.tick(0); self.tick(2)
                if source == 'positions': d.mt5_client.get_positions.return_value = [{'ticket':'1'}]
                if source == 'orders': d.mt5_client.get_orders.return_value = [{'ticket':'2'}]
                if source == 'journal': d.command_processor.managed_positions.has_pending_management.return_value = True
                if source == 'unknown': d.mt5_client.get_positions.return_value = None
                if source == 'local_turbo': d.gold_turbo = object()
                self.tick(3); self.tick(4)
                self.assertEqual(self.times('commands'), [0, 2, 3, 4])

    def test_failed_polls_do_not_count_as_empty_and_do_not_slow_protection(self):
        def failure():
            self.record('commands')
            raise RuntimeError('gateway unavailable')
        self.daemon.command_processor.process_pending_commands.side_effect = failure
        for now in range(4): self.tick(now)
        self.assertEqual(self.times('commands'), [0, 1, 2, 3])
        self.assertEqual(self.times('protection'), [0, 1, 2, 3])

    def test_processed_command_forces_native_refresh_and_fast_followup(self):
        self.daemon.command_processor.process_pending_commands.side_effect = lambda: self.record('commands') or (1 if self.now == 6 else 0)
        for now in range(8): self.tick(now)
        self.assertEqual(self.times('commands'), [0, 2, 6, 7])
        self.assertEqual(self.times('snapshot'), [0, 5, 6])
        self.daemon.state_sync_mgr.invalidate.assert_called_once()

    def test_delayed_cloud_stage_runs_due_protection_before_the_next_stage(self):
        def delayed_heartbeat():
            self.record('heartbeat')
            self.now += 3
            return True
        self.daemon.heartbeat_mgr.send_heartbeat.side_effect = delayed_heartbeat
        self.tick(0)
        self.assertEqual(self.events[:5], [('protection',0),('commands',0),('heartbeat',0),('protection',3),('snapshot',3)])

    def test_slow_active_poll_does_not_add_an_extra_wait_after_transport_returns(self):
        self.daemon.mt5_client.get_positions.return_value = [{'ticket':'p1'}]
        def delayed_poll():
            self.record('commands')
            if self.now == 0: self.now = 3
            return 0
        self.daemon.command_processor.process_pending_commands.side_effect = delayed_poll
        self.tick(0); self.tick(3.2)
        self.assertEqual(self.times('commands'), [0, 3.2])
        self.assertEqual(self.times('protection'), [0, 3])

    def test_invalid_timing_configuration_is_rejected(self):
        Config.validate_intervals()
        for name, value in [('POLL_INTERVAL_SECONDS',0),('POLL_INTERVAL_SECONDS',float('nan')),
                            ('IDLE_POLL_MAX_INTERVAL_SECONDS',6),('PROTECTION_INTERVAL_SECONDS',2),
                            ('HEARTBEAT_INTERVAL_SECONDS',16),('STATE_SYNC_INTERVAL_SECONDS',21),
                            ('STATE_SYNC_MAX_INTERVAL_SECONDS',21)]:
            with self.subTest(name=name), patch.object(Config, name, value):
                with self.assertRaises(ValueError): Config.validate_intervals()

    def test_cloud_poll_distinguishes_failed_or_incomplete_reads_from_an_empty_queue(self):
        cloud = CloudClient.__new__(CloudClient)
        cloud.base_url = 'https://example.invalid'; cloud.bridge_id = 'bridge'
        for response in [(503, {'success':False}), (200, {'success':True}), (200, {'success':True,'commands':None})]:
            with self.subTest(response=response), patch.object(cloud, '_post', return_value=response):
                with self.assertRaises(RuntimeError): cloud.poll_commands()
        with patch.object(cloud, '_post', return_value=(200, {'success':True,'commands':[]})):
            self.assertEqual(cloud.poll_commands(), [])
