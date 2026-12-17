"""
Unit test suite for HashiBot MT5 Agent Core (Phase 8C-2)
Tests config validation, cloud client payload formatting, MT5 client retcode classification,
volume normalization, command processor dispatch, single instance locking, and fail-closed checks.
"""

import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

# Ensure agent directory is in sys.path
AGENT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if AGENT_DIR not in sys.path:
    sys.path.insert(0, AGENT_DIR)

from config import Config
from cloud_client import CloudClient
from mt5_client import MT5Client
from command_processor import CommandProcessor
from weekend_guard import weekend_entry_allowed
from state_sync import StateSyncManager
from symbol_sync import SymbolSyncManager
from market_data import MarketDataPublisher, REQUIRED_SYMBOLS, SCANNER_TIMEFRAMES


class TestMT5AgentConfig(unittest.TestCase):
    def test_config_validation(self):
        old = (Config.MT5_TERMINAL_PATH, Config.ACCOUNT_ID, Config.OWNER_ID, Config.CREDENTIAL_REF, Config.BRIDGE_TOKEN)
        Config.SUPABASE_URL = "http://localhost:3000"
        Config.SUPABASE_SERVICE_ROLE_KEY = "test-service-key"
        Config.BRIDGE_ID = "bridge-test-01"
        Config.MT5_TERMINAL_PATH = r"C:\Program Files\MetaTrader 5\terminal64.exe"
        Config.ACCOUNT_ID = "00000000-0000-0000-0000-000000000001"
        Config.OWNER_ID = "00000000-0000-0000-0000-000000000002"
        Config.CREDENTIAL_REF = "00000000-0000-0000-0000-000000000003"
        Config.BRIDGE_TOKEN = "x" * 32
        try:
            Config.validate()
        except ValueError:
            self.fail("Config.validate() raised ValueError unexpectedly!")
        finally:
            Config.MT5_TERMINAL_PATH, Config.ACCOUNT_ID, Config.OWNER_ID, Config.CREDENTIAL_REF, Config.BRIDGE_TOKEN = old

    def test_missing_config_raises(self):
        old_url = Config.SUPABASE_URL
        Config.SUPABASE_URL = ""
        with self.assertRaises(ValueError):
            Config.validate()
        Config.SUPABASE_URL = old_url


class TestMT5ClientUnit(unittest.TestCase):
    def test_retcode_classification(self):
        res10009 = MT5Client.classify_retcode(10009)
        self.assertTrue(res10009["is_success"])
        self.assertEqual(res10009["category"], "success")

        res10014 = MT5Client.classify_retcode(10014)
        self.assertFalse(res10014["is_success"])
        self.assertEqual(res10014["category"], "validation_failed")

        res10019 = MT5Client.classify_retcode(10019)
        self.assertFalse(res10019["is_success"])
        self.assertEqual(res10019["category"], "insufficient_margin")

    def test_volume_normalization(self):
        norm1 = MT5Client.normalize_volume(0.019, vol_min=0.01, vol_max=10.0, vol_step=0.01)
        self.assertEqual(norm1, 0.01)

        norm2 = MT5Client.normalize_volume(0.05, vol_min=0.10, vol_max=10.0, vol_step=0.10)
        self.assertEqual(norm2, 0.10)


class TestMarketDataPublisher(unittest.TestCase):
    def test_six_symbols_publish_once_with_real_timeframes(self):
        cloud, terminal = MagicMock(), MagicMock()
        terminal.check_connection.return_value = True
        terminal.get_symbol_info.side_effect = lambda symbol: {"broker_symbol": symbol}
        terminal.get_market_data.side_effect = lambda canonical, broker, frames, bars=140: {
            "canonical_symbol": canonical, "broker_symbol": broker, "bid": 1.0, "ask": 1.1,
            "candles": [{"timeframe": tf, "open_time":f"2026-01-01T00:{i:02}:00Z", "open": 1, "high": 2, "low": 1, "close": 1.5} for tf in frames for i in range(60)],
        }
        cloud.publish_market_data.return_value = True
        self.assertTrue(MarketDataPublisher(cloud, terminal).publish("account-id"))
        self.assertEqual(terminal.get_market_data.call_count, len(REQUIRED_SYMBOLS))
        cloud.publish_market_data.assert_called_once()
        self.assertEqual({c["timeframe"] for c in cloud.publish_market_data.call_args.args[1][0]["candles"]}, set(SCANNER_TIMEFRAMES))

    def test_missing_terminal_candles_rejects_entire_publication(self):
        cloud, terminal = MagicMock(), MagicMock()
        terminal.check_connection.return_value = True
        terminal.get_symbol_info.return_value = {"broker_symbol": "EURUSD"}
        terminal.get_market_data.return_value = {"candles": []}
        self.assertFalse(MarketDataPublisher(cloud, terminal).publish("account-id"))
        cloud.publish_market_data.assert_not_called()


class TestCommandProcessor(unittest.TestCase):
    def setUp(self):
        self.cloud_client = MagicMock()
        self.mt5_client = MagicMock()
        self.processor = CommandProcessor(self.cloud_client, self.mt5_client)

    def executable_command(self, command):
        Config.ACCOUNT_ID = "account-test"
        command["account_id"] = "account-test"
        command["execution_context"] = {
            "account_configured": True, "bridge_healthy": True, "terminal_authenticated": True,
            "credential_capability": "master", "trade_permission": True, "autotrading": True,
            "operational": True, "monitor_healthy": True, "execution_enabled": True,
            "risk_policy_resolved": True, "capital_allocation_resolved": True,
            "command_account_matches": True,
            "command_expires_at": (datetime.now(timezone.utc) + timedelta(minutes=1)).isoformat(),
        }
        return command

    @patch("command_processor.weekend_entry_allowed", side_effect=lambda symbol, certified:
           weekend_entry_allowed(symbol, certified, datetime(2026, 11, 30, 12, tzinfo=timezone.utc)))
    def test_process_place_order(self, entry_clock):
        self.cloud_client.poll_commands.return_value = [self.executable_command({
            "id": "cmd-1",
            "operation": "place_order",
            "payload": {"symbol": "EURUSD", "side": "buy", "volume": 0.1}
        })]
        self.mt5_client.place_order.return_value = {
            "success": True,
            "ticket": "999",
            "deal_ticket": "888",
            "executed_price": 1.0850,
            "executed_volume": 0.1,
            "retcode": 10009
        }

        count = self.processor.process_pending_commands()
        self.assertEqual(count, 1)
        entry_clock.assert_called_once_with("EURUSD", False)
        self.mt5_client.place_order.assert_called_once()
        self.cloud_client.ack_command.assert_called_once_with(
            command_id="cmd-1",
            success=True,
            error_code=None,
            error_message=None,
            result_data=self.mt5_client.place_order.return_value
        )

    @patch("command_processor.weekend_entry_allowed", side_effect=lambda symbol, certified:
           weekend_entry_allowed(symbol, certified, datetime(2026, 12, 5, 12, tzinfo=timezone.utc)))
    def test_process_place_order_blocks_fx_on_weekend(self, entry_clock):
        self.cloud_client.poll_commands.return_value = [self.executable_command({
            "id": "weekend-fx",
            "operation": "place_order",
            "payload": {"symbol": "EURUSD", "side": "buy", "volume": 0.1, "certified": True}
        })]
        self.assertEqual(self.processor.process_pending_commands(), 1)
        entry_clock.assert_called_once_with("EURUSD", True)
        self.mt5_client.place_order.assert_not_called()
        self.cloud_client.ack_command.assert_called_once_with(
            "weekend-fx", False, "WEEKEND_FX_METALS_ENTRY_BLOCKED",
            "UTC rotation blocks new FX/Metals entries", {},
        )

    def test_process_modify_position(self):
        self.cloud_client.poll_commands.return_value = [self.executable_command({
            "id": "cmd-2",
            "operation": "modify_position",
            "payload": {"ticket": "999", "sl": 1.0820, "tp": 1.0910}
        })]
        self.mt5_client.modify_position.return_value = {
            "success": True,
            "ticket": "999",
            "sl": 1.0820,
            "tp": 1.0910
        }

        count = self.processor.process_pending_commands()
        self.assertEqual(count, 1)
        self.cloud_client.ack_command.assert_called_once_with(
            command_id="cmd-2",
            success=True,
            error_code=None,
            error_message=None,
            result_data=self.mt5_client.modify_position.return_value
        )


class TestStateSyncCadence(unittest.TestCase):
    def setUp(self):
        self.now = 0
        self.cloud, self.terminal = MagicMock(), MagicMock()
        self.cloud.sync_state.return_value = True
        self.terminal.check_connection.return_value = True
        self.account = {'login':123, 'broker':'Broker', 'server':'Demo', 'environment':'demo',
                        'balance':500, 'equity':500, 'margin':0, 'free_margin':500, 'profit':0,
                        'currency':'USD', 'credit':0, 'connected':True}
        self.positions, self.orders, self.history = [], [], []
        self.calendar = None
        self.terminal.get_account_info.side_effect = lambda: {**self.account, 'financial_observed_at':self.stamp()}
        self.terminal.get_positions.side_effect = lambda: list(self.positions)
        self.terminal.get_orders.side_effect = lambda: list(self.orders)
        self.terminal.get_history.side_effect = self.read_history
        self.terminal.get_terminal_info.return_value = {'connected':True, 'autotrading':True}
        self.manager = StateSyncManager(self.cloud, self.terminal, clock=lambda: self.now)
        calendar = patch('state_sync.read_economic_calendar', lambda *args, **kwargs: None if self.calendar is None else {**self.calendar,'observed_at':self.stamp()})
        calendar.start(); self.addCleanup(calendar.stop)
        intervals = patch.object(Config, 'STATE_SYNC_MAX_INTERVAL_SECONDS', 20)
        intervals.start(); self.addCleanup(intervals.stop)

    def stamp(self, offset=0):
        return (datetime(2026,12,1,tzinfo=timezone.utc)+timedelta(seconds=self.now+offset)).isoformat()

    def read_history(self):
        self.terminal.last_history_range = {'from':self.stamp(-30*86400), 'to':self.stamp()}
        return list(self.history)

    def sync(self, now):
        self.now = now
        return self.manager.sync_account_state()

    def test_flat_unchanged_account_uploads_new_native_evidence_every_twenty_seconds(self):
        self.calendar = {'complete':True, 'high_impact_in_window':False}
        self.assertTrue(self.sync(0))
        for at in (5,10,15):
            self.assertTrue(self.sync(at))
            self.assertEqual(self.manager.last_uploaded_at, 0)
        self.assertEqual(self.cloud.sync_state.call_count, 1)
        self.assertTrue(self.sync(20))
        self.assertEqual(self.cloud.sync_state.call_count, 2)
        payload = self.cloud.sync_state.call_args.kwargs
        self.assertEqual(payload['snapshot_extra']['financial_observed_at'], self.stamp())
        self.assertEqual(payload['snapshot_extra']['economic_calendar']['observed_at'], self.stamp())
        self.assertEqual(payload['snapshot_extra']['history_coverage']['to'], self.stamp())
        self.assertEqual(self.manager.last_uploaded_at, 20)
        self.assertEqual(self.terminal.get_account_info.call_count, 5)

    def test_financial_history_and_news_changes_upload_at_the_next_observation(self):
        self.sync(0)
        self.account['balance'] = 501; self.sync(5)
        self.account['credit'] = 10; self.sync(10)
        self.history.append({'ticket':'deposit', 'profit':1}); self.sync(15)
        self.calendar = {'complete':True, 'high_impact_in_window':True}; self.sync(20)
        self.calendar = None; self.sync(25)
        self.assertEqual(self.cloud.sync_state.call_count, 6)

    def test_nondividing_observation_interval_refreshes_before_exceeding_the_ceiling(self):
        with patch.object(Config, 'STATE_SYNC_INTERVAL_SECONDS', 3):
            for at in range(0, 22, 3): self.sync(at)
        self.assertEqual(self.cloud.sync_state.call_count, 2)
        self.assertEqual(self.manager.last_uploaded_at, 18)

    def test_active_positions_and_pending_orders_keep_every_observation_uploaded(self):
        self.positions = [{'ticket':'p1', 'symbol':'EURUSD', 'side':'buy', 'quantity':0.1,
                           'entry_price':1.1, 'current_price':1.1, 'sl':1.09, 'tp':1.12, 'unrealized_pnl':0}]
        self.sync(0); self.sync(5)
        self.positions = []; self.orders = [{'ticket':'o1', 'symbol':'EURUSD', 'quantity':0.1}]
        self.sync(10); self.sync(15)
        self.assertEqual(self.cloud.sync_state.call_count, 4)

    def test_failed_upload_does_not_advance_freshness_and_retries_unchanged_evidence(self):
        self.sync(0)
        self.account['balance'] = 501
        self.cloud.sync_state.return_value = False
        self.assertFalse(self.sync(5)); self.assertEqual(self.manager.last_uploaded_at, 0)
        self.cloud.sync_state.return_value = True
        self.assertTrue(self.sync(10))
        self.assertEqual(self.cloud.sync_state.call_count, 3)
        self.assertEqual(self.manager.last_uploaded_at, 10)

    def test_reconnect_command_and_failed_native_read_invalidate_only_the_upload_cache(self):
        self.sync(0)
        self.terminal.check_connection.return_value = False
        self.assertFalse(self.sync(5)); self.assertEqual(self.manager.last_uploaded_at, 0)
        self.terminal.check_connection.return_value = True
        self.sync(10)
        self.manager.invalidate(); self.sync(11)
        self.terminal.get_positions.side_effect = RuntimeError('native read unavailable')
        with self.assertRaises(RuntimeError): self.sync(12)
        self.assertEqual(self.manager.last_uploaded_at, 11)
        self.terminal.get_positions.side_effect = lambda: []
        self.sync(13)
        self.assertEqual(self.cloud.sync_state.call_count, 4)


if __name__ == "__main__":
    unittest.main()
