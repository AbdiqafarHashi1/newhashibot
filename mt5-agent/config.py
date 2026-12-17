"""Deterministic, fail-closed configuration for the canonical MT5 worker."""

import os
import math
import uuid
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv, dotenv_values

AGENT_DIR = Path(__file__).resolve().parent
DOTENV_PATH = Path(os.environ.get("MT5_ENV_FILE", AGENT_DIR / ".env")).resolve()
_downloaded_config = dotenv_values(DOTENV_PATH, interpolate=False).get("MT5_BOOTSTRAP_VERSION") == "1"
load_dotenv(DOTENV_PATH, override=False, interpolate=not _downloaded_config)


class Config:
    """Environment contract. Secrets are fetched by the worker and never configured here."""

    SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
    SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    BRIDGE_TOKEN = os.getenv("MT5_BRIDGE_TOKEN", "")
    BRIDGE_ID = os.getenv("BRIDGE_ID", "")
    ACCOUNT_ID = os.getenv("MT5_ACCOUNT_ID", "")
    OWNER_ID = os.getenv("MT5_OWNER_ID", "")
    CUSTOMER_EXECUTION_ACCOUNT_ID = os.getenv("HASHIBOT_EXECUTION_ACCOUNT_ID", "")
    CUSTOMER_PAIRING_CODE = os.getenv("HASHIBOT_PAIRING_CODE", "")
    CREDENTIAL_REF = os.getenv("MT5_CREDENTIAL_REF", "")
    MT5_TERMINAL_PATH: Optional[str] = os.getenv("MT5_TERMINAL_PATH")
    MT5_TERMINAL_DATA_PATH: Optional[str] = os.getenv("MT5_TERMINAL_DATA_PATH")
    MT5_PORTABLE = os.getenv("MT5_PORTABLE", "false").lower() in ("1", "true", "yes")
    WORKER_ID = os.getenv("MT5_WORKER_ID", f"worker-{os.getpid()}")
    # Fresh per process; the server grants one active process lease for a
    # downloaded account token. A copied package cannot claim a second worker.
    INSTANCE_ID = str(uuid.uuid4())
    BOOTSTRAP_VERSION = os.getenv("MT5_BOOTSTRAP_VERSION", "")
    EXPECTED_ENVIRONMENT = os.getenv("MT5_EXPECTED_ENVIRONMENT", "")
    RUNTIME_DIR = os.getenv("MT5_RUNTIME_DIR", str(AGENT_DIR / ".runtime"))
    POLL_INTERVAL_SECONDS = float(os.getenv("POLL_INTERVAL_SECONDS", "1"))
    IDLE_POLL_MAX_INTERVAL_SECONDS = float(os.getenv("IDLE_POLL_MAX_INTERVAL_SECONDS", "5"))
    PROTECTION_INTERVAL_SECONDS = float(os.getenv("PROTECTION_INTERVAL_SECONDS", str(min(POLL_INTERVAL_SECONDS, 1.0))))
    HEARTBEAT_INTERVAL_SECONDS = float(os.getenv("HEARTBEAT_INTERVAL_SECONDS", "10"))
    STATE_SYNC_INTERVAL_SECONDS = float(os.getenv("STATE_SYNC_INTERVAL_SECONDS", "5"))
    STATE_SYNC_MAX_INTERVAL_SECONDS = float(os.getenv("STATE_SYNC_MAX_INTERVAL_SECONDS", "20"))
    SYMBOL_SYNC_INTERVAL_SECONDS = float(os.getenv("SYMBOL_SYNC_INTERVAL_SECONDS", "30"))
    MARKET_DATA_INTERVAL_SECONDS = float(os.getenv("MARKET_DATA_INTERVAL_SECONDS", "30"))
    ALLOW_LIVE_EXECUTION = os.getenv("MT5_ALLOW_LIVE_EXECUTION", "false").lower() in ("1", "true", "yes")
    DATA_ONLY = os.getenv("MT5_DATA_ONLY", "false").lower() in ("1", "true", "yes")
    MARKET_DATA_FEED_ID = os.getenv("MT5_MARKET_DATA_FEED_ID", "")
    ALLOW_OFFLINE_TEST_MODE = os.getenv("ALLOW_OFFLINE_TEST_MODE", "false").lower() in ("1", "true", "yes")
    LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")
    GOLD_TURBO_ENABLED = os.getenv("HASHIBOT_GOLD_TURBO_ENABLED", "false").lower() in ("1", "true", "yes")
    AGENT_VERSION = "1.5.0-owner-bootstrap"

    # Populated only after the authorized credential exchange.
    ACCOUNT_NUMBER: Optional[int] = None
    PASSWORD: Optional[str] = None
    SERVER: Optional[str] = None

    @staticmethod
    def _uuid(name: str, value: str, required: bool = True) -> None:
        if not value and not required:
            return
        try:
            uuid.UUID(value)
        except (ValueError, TypeError, AttributeError):
            raise ValueError(f"BRIDGE_CONFIGURATION_ERROR: {name} must be a UUID") from None

    @classmethod
    def validate(cls, check_paths: bool = False) -> None:
        cls.validate_intervals()
        missing = [name for name, value in {
            "SUPABASE_URL": cls.SUPABASE_URL, "BRIDGE_ID": cls.BRIDGE_ID,
            "MT5_TERMINAL_PATH": cls.MT5_TERMINAL_PATH,
        }.items() if not value]
        if len(cls.BRIDGE_TOKEN) < 32:
            missing.append("MT5_BRIDGE_TOKEN (minimum 32 characters)")
        if bool(cls.ACCOUNT_ID) != bool(cls.OWNER_ID):
            missing.append("MT5_ACCOUNT_ID and MT5_OWNER_ID (both or neither)")
        if cls.ACCOUNT_ID and not cls.CREDENTIAL_REF:
            missing.append("MT5_CREDENTIAL_REF")
        if missing:
            raise ValueError("BRIDGE_CONFIGURATION_ERROR: missing " + ", ".join(missing))
        if cls.BOOTSTRAP_VERSION:
            if cls.BOOTSTRAP_VERSION != "1" or cls.EXPECTED_ENVIRONMENT not in ("demo", "live"):
                raise ValueError("BRIDGE_CONFIGURATION_ERROR: invalid downloaded account environment")
            if not cls.ACCOUNT_ID or not cls.OWNER_ID or not cls.CREDENTIAL_REF or not cls.WORKER_ID:
                raise ValueError("BRIDGE_CONFIGURATION_ERROR: downloaded account identity is incomplete")
            if not cls.BRIDGE_TOKEN.startswith("hbmt5_") or len(cls.BRIDGE_TOKEN) != 70:
                raise ValueError("BRIDGE_CONFIGURATION_ERROR: account-scoped bridge token is required")
            if cls.SUPABASE_SERVICE_ROLE_KEY:
                raise ValueError("BRIDGE_CONFIGURATION_ERROR: downloaded agents must not contain a service key")
            if not cls.DATA_ONLY and not cls.CUSTOMER_EXECUTION_ACCOUNT_ID:
                raise ValueError("BRIDGE_CONFIGURATION_ERROR: execution account pairing is required")
            if not cls.SUPABASE_URL.startswith("https://"):
                raise ValueError("BRIDGE_CONFIGURATION_ERROR: downloaded agents require HTTPS")
        if cls.DATA_ONLY and (not cls.MARKET_DATA_FEED_ID or cls.CUSTOMER_EXECUTION_ACCOUNT_ID or cls.CUSTOMER_PAIRING_CODE):
            raise ValueError("DATA_ONLY_CONFIGURATION_REQUIRED: dedicated feed identity, no customer execution pairing")
        cls._uuid("HASHIBOT_EXECUTION_ACCOUNT_ID", cls.CUSTOMER_EXECUTION_ACCOUNT_ID, False)
        if cls.CUSTOMER_PAIRING_CODE and not cls.CUSTOMER_EXECUTION_ACCOUNT_ID:
            raise ValueError("BRIDGE_CONFIGURATION_ERROR: pairing needs execution account ID")
        if cls.CUSTOMER_PAIRING_CODE and (len(cls.CUSTOMER_PAIRING_CODE) != 10 or not cls.CUSTOMER_PAIRING_CODE.isdecimal()):
            raise ValueError("BRIDGE_CONFIGURATION_ERROR: pairing code must contain ten digits")
        cls._uuid("MT5_ACCOUNT_ID", cls.ACCOUNT_ID, False)
        cls._uuid("MT5_OWNER_ID", cls.OWNER_ID, False)
        cls._uuid("MT5_CREDENTIAL_REF", cls.CREDENTIAL_REF, False)
        if check_paths:
            terminal = Path(str(cls.MT5_TERMINAL_PATH))
            if not terminal.is_file():
                raise ValueError(f"TERMINAL_NOT_FOUND: MT5_TERMINAL_PATH={terminal}")
            if cls.MT5_TERMINAL_DATA_PATH and not Path(cls.MT5_TERMINAL_DATA_PATH).is_dir():
                raise ValueError(f"DATA_PATH_NOT_FOUND: MT5_TERMINAL_DATA_PATH={cls.MT5_TERMINAL_DATA_PATH}")
            if cls.MT5_PORTABLE and not cls.MT5_TERMINAL_DATA_PATH:
                raise ValueError("BRIDGE_CONFIGURATION_ERROR: portable mode requires MT5_TERMINAL_DATA_PATH")

    @classmethod
    def validate_intervals(cls) -> None:
        """Keep idle savings inside the command and evidence freshness contracts."""
        for name in ("POLL_INTERVAL_SECONDS", "IDLE_POLL_MAX_INTERVAL_SECONDS",
                     "PROTECTION_INTERVAL_SECONDS", "HEARTBEAT_INTERVAL_SECONDS",
                     "STATE_SYNC_INTERVAL_SECONDS", "STATE_SYNC_MAX_INTERVAL_SECONDS",
                     "SYMBOL_SYNC_INTERVAL_SECONDS", "MARKET_DATA_INTERVAL_SECONDS"):
            value = getattr(cls, name)
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) or value <= 0:
                raise ValueError(f"BRIDGE_CONFIGURATION_ERROR: {name} must be finite and positive")
        if not cls.POLL_INTERVAL_SECONDS <= cls.IDLE_POLL_MAX_INTERVAL_SECONDS <= 5:
            raise ValueError("BRIDGE_CONFIGURATION_ERROR: command polling must satisfy active <= idle <= 5 seconds")
        if cls.PROTECTION_INTERVAL_SECONDS > min(cls.POLL_INTERVAL_SECONDS, 1):
            raise ValueError("BRIDGE_CONFIGURATION_ERROR: protection interval must not exceed active polling or 1 second")
        if not cls.STATE_SYNC_INTERVAL_SECONDS <= cls.STATE_SYNC_MAX_INTERVAL_SECONDS <= 20:
            raise ValueError("BRIDGE_CONFIGURATION_ERROR: snapshot intervals must satisfy observation <= freshness refresh <= 20 seconds")
        if cls.HEARTBEAT_INTERVAL_SECONDS > 15:
            raise ValueError("BRIDGE_CONFIGURATION_ERROR: heartbeat interval must not exceed 15 seconds")
