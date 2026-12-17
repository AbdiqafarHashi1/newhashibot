"""Account-scoped bootstrap transport and native-environment regressions; no network or trades."""
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from config import Config
from cloud_client import CloudClient
from main import MT5AgentDaemon

ACCOUNT = '11111111-1111-4111-8111-111111111111'
OWNER = '22222222-2222-4222-8222-222222222222'
EXECUTION = '33333333-3333-4333-8333-333333333333'
CREDENTIAL = '44444444-4444-4444-8444-444444444444'
SETTINGS = dict(SUPABASE_URL='https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY='',
                BRIDGE_TOKEN='hbmt5_' + 'a' * 64, BRIDGE_ID='hbmt5-fixture',
                ACCOUNT_ID=ACCOUNT, OWNER_ID=OWNER, CREDENTIAL_REF=CREDENTIAL,
                CUSTOMER_EXECUTION_ACCOUNT_ID=EXECUTION, CUSTOMER_PAIRING_CODE='0123456789',
                MT5_TERMINAL_PATH=r'C:\MT5\terminal64.exe', BOOTSTRAP_VERSION='1',
                EXPECTED_ENVIRONMENT='demo', WORKER_ID='worker-fixture', DATA_ONLY=False,
                ALLOW_LIVE_EXECUTION=False, GOLD_TURBO_ENABLED=False)


class TestOwnerBootstrap(unittest.TestCase):
    def test_scoped_config_and_no_service_role(self):
        with patch.multiple(Config, **SETTINGS):
            Config.validate()
            for key, value in [('EXPECTED_ENVIRONMENT', 'testnet'), ('BOOTSTRAP_VERSION', '2'),
                               ('SUPABASE_SERVICE_ROLE_KEY', 'forbidden-project-key'),
                               ('CUSTOMER_EXECUTION_ACCOUNT_ID', ''), ('SUPABASE_URL', 'http://fixture.invalid')]:
                with self.subTest(key=key), patch.object(Config, key, value):
                    with self.assertRaises(ValueError):
                        Config.validate()

    def test_transport_adds_process_and_account_scope_without_gateway_secret(self):
        response = MagicMock(status_code=200)
        response.json.return_value = {'success': True}
        transport = MagicMock()
        transport.post.return_value = response
        with patch.multiple(Config, **SETTINGS), patch('cloud_client.HAS_REQUESTS', True), patch('cloud_client.requests', transport, create=True):
            client = CloudClient()
            status, _ = client._post(client._bridge_url('register_bridge'),
                                     {'bridge_id': Config.BRIDGE_ID, 'worker_id': Config.WORKER_ID})
            self.assertEqual(status, 200)
            sent = transport.post.call_args.kwargs
            self.assertEqual(sent['json']['account_id'], ACCOUNT)
            self.assertEqual(sent['json']['owner_id'], OWNER)
            self.assertEqual(sent['json']['instance_id'], Config.INSTANCE_ID)
            self.assertEqual(sent['headers']['X-MT5-Bridge-Token'], SETTINGS['BRIDGE_TOKEN'])
            self.assertNotIn('Authorization', sent['headers'])
            self.assertNotIn('apikey', sent['headers'])
            self.assertNotIn('password', sent['json'])

    def test_native_environment_mismatch_stops_before_pairing(self):
        with patch.multiple(Config, **SETTINGS):
            daemon = MT5AgentDaemon.__new__(MT5AgentDaemon)
            daemon.mt5_client = MagicMock()
            daemon.mt5_client.initialize.return_value = True
            daemon.mt5_client.verify_connection.return_value = {'ok': True, 'account': {
                'connected': True, 'environment': 'live', 'trade_allowed': True, 'trade_expert': True}}
            daemon.cloud_client = MagicMock()
            daemon.credential_capability = 'master'
            self.assertFalse(daemon.connect_mt5())
            daemon.cloud_client.pair_customer_account.assert_not_called()
            self.assertFalse(daemon.mt5_client.is_connected)
            daemon.mt5_client.verify_connection.return_value['account']['environment'] = 'demo'
            self.assertTrue(daemon.connect_mt5())
            daemon.cloud_client.pair_customer_account.assert_called_once()


if __name__ == '__main__':
    unittest.main()
