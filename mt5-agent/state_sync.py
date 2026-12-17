import os
import hashlib
import json
import time
from datetime import datetime
from config import Config
from economic_calendar import read_economic_calendar
"""
HashiBot MT5 Agent - State Synchronization Manager
Periodically captures MT5 account balance, equity, margin, open positions, and orders,
syncing them with the cloud database.
"""

from cloud_client import CloudClient
from mt5_client import MT5Client
from logging_config import logger

class StateSyncManager:
    def __init__(self, cloud_client: CloudClient, mt5_client: MT5Client, clock=None):
        self.cloud_client = cloud_client
        self.mt5_client = mt5_client
        self._clock = clock or time.monotonic
        self.last_uploaded_at = None
        self._last_state_digest = None

    def invalidate(self):
        """A reconnect or processed command needs a new native upload."""
        self._last_state_digest = None

    @staticmethod
    def _state_digest(payload):
        # These timestamps describe repeated observations, not changed account
        # state. Never modify the real payload or advance cloud freshness on a
        # skipped upload. Each eventual upload contains newly read evidence.
        snapshot = dict(payload['snapshot_extra'])
        snapshot.pop('financial_observed_at', None)
        coverage = snapshot.get('history_coverage')
        if isinstance(coverage, dict) and coverage.get('from') and coverage.get('to'):
            start = datetime.fromisoformat(str(coverage['from']).replace('Z', '+00:00'))
            end = datetime.fromisoformat(str(coverage['to']).replace('Z', '+00:00'))
            snapshot['history_coverage'] = {**coverage, 'from': None, 'to': None, 'range_seconds': (end-start).total_seconds()}
        calendar = snapshot.get('economic_calendar')
        if isinstance(calendar, dict):
            snapshot['economic_calendar'] = {key: value for key, value in calendar.items() if key != 'observed_at'}
        state = {**payload, 'snapshot_extra': snapshot,
                 'scope': [Config.OWNER_ID, Config.BRIDGE_ID, Config.WORKER_ID]}
        return hashlib.sha256(json.dumps(state, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()

    def sync_account_state(self) -> bool:
        if not self.mt5_client.check_connection():
            self.invalidate()
            logger.debug("[StateSync] Skipped sync - MT5 terminal not connected")
            return False

        try:
            acc_info = self.mt5_client.get_account_info()
            positions = self.mt5_client.get_positions()
            orders = self.mt5_client.get_orders()
            history = self.mt5_client.get_history()
            terminal = self.mt5_client.get_terminal_info()
        except Exception:
            self.invalidate()
            raise
        
        account_number = str(acc_info.get("login", ""))
        broker = acc_info.get("broker", "Unknown")
        balance = acc_info.get("balance", 0.0)
        equity = acc_info.get("equity", 0.0)
        margin = acc_info.get("margin", 0.0)
        unrealized_pnl = acc_info.get("profit", 0.0)

        if not account_number or account_number == "0":
            logger.warning("[StateSync] Invalid account number retrieved from MT5 terminal")
            return False

        payload = dict(
            account_number=account_number,
            broker=broker,
            balance=balance,
            equity=equity,
            margin=margin,
            unrealized_pnl=unrealized_pnl,
            positions=positions,
            orders=orders,
            history=history,
            account_id=Config.ACCOUNT_ID or None,
            snapshot_extra={
                "gold_turbo_certifications": self.gold_turbo.certification_evidence() if getattr(self,"gold_turbo",None) is not None else [],
                "economic_calendar": read_economic_calendar(os.getenv("MT5_NEWS_CONTEXT_PATH",""),acc_info.get("login"),acc_info.get("server"),common_data_path=terminal.get("commondata_path") if terminal.get("connected") is True else None),
                "environment": acc_info.get("environment"), "hedging": acc_info.get("hedging"), "history_coverage": getattr(self.mt5_client, "last_history_range", None),
                "margin_level": acc_info.get("margin_level"), "currency": acc_info.get("currency"),
                "free_margin": acc_info.get("free_margin"),
                "account_credit_amount": acc_info.get("credit"),
                "ai_management": {"schema":"ai-execution-management/v1","version":"1","kinds":["FULL_TARGET"]+(["TP1_THEN_RUNNER"] if acc_info.get("hedging") is True else []),"breakEven":True,"maximumHoldingSeconds":86400},
                "financial_observed_at": acc_info.get("financial_observed_at"),
                "margin_so_mode": acc_info.get("margin_so_mode"), "margin_so_call": acc_info.get("margin_so_call"), "margin_so_so": acc_info.get("margin_so_so"),
                "leverage": acc_info.get("leverage"), "account_name": acc_info.get("name"),
                "server": acc_info.get("server"), "terminal_authenticated": True,
                "trade_permission": acc_info.get("trade_allowed", False),
                "autotrading": terminal.get("autotrading", False), "terminal": terminal,
            },
        )

        observed_at = self._clock()
        digest = self._state_digest(payload)
        # Active positions/orders keep the existing five-second upload cadence.
        # Only fully observed flat accounts suppress identical uploads.
        flat = (positions == [] and orders == [] and isinstance(history, list)
                and acc_info.get('connected') is True and terminal.get('connected') is True
                and getattr(self, 'gold_turbo', None) is None)
        age = None if self.last_uploaded_at is None else observed_at-self.last_uploaded_at
        if (flat and digest == self._last_state_digest and age is not None
                and 0 <= age < Config.STATE_SYNC_MAX_INTERVAL_SECONDS
                and age + Config.STATE_SYNC_INTERVAL_SECONDS <= Config.STATE_SYNC_MAX_INTERVAL_SECONDS):
            logger.debug('[StateSync] Native state unchanged; cloud freshness remains at the last successful upload')
            return True

        success = self.cloud_client.sync_state(**payload)

        if success:
            self._last_state_digest = digest
            self.last_uploaded_at = observed_at
            logger.debug(f"[StateSync] State synchronized: Equity=${equity:.2f}, Balance=${balance:.2f}, Positions={len(positions)}")
        else:
            self.invalidate()
            logger.warning(f"[StateSync] Failed to sync account state for #{account_number}")

        return success
