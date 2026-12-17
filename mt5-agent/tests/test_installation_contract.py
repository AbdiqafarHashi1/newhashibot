"""Exercise a downloaded package's real config loader without MT5 or a network.

All account identities and tokens below are synthetic. A terminal fixture is
only an empty local file; no executable or worker entry point is invoked.
"""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


PACKAGE = Path(__file__).resolve().parents[1]
IDENTITY = "00000000-0000-4000-8000-000000000001"
SYNTHETIC_TOKEN = "hbmt5_" + "a" * 64


class InstallationContractTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="hashibot package ")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.terminal = self.root / "Terminal #One ${KEEP_LITERAL}" / "terminal64.exe"
        self.terminal.parent.mkdir()
        self.terminal.write_bytes(b"")
        self.env_path = self.root / ".env"
        self.other_directory = self.root / "unrelated working folder"
        self.other_directory.mkdir()
        self.values = {
            "SUPABASE_URL": "https://fixture.invalid",
            "MT5_BOOTSTRAP_VERSION": "1",
            "MT5_BRIDGE_TOKEN": SYNTHETIC_TOKEN,
            "BRIDGE_ID": "hbmt5-" + IDENTITY,
            "MT5_WORKER_ID": "worker-" + IDENTITY,
            "MT5_ACCOUNT_ID": IDENTITY,
            "MT5_OWNER_ID": IDENTITY,
            "MT5_CREDENTIAL_REF": IDENTITY,
            "HASHIBOT_EXECUTION_ACCOUNT_ID": IDENTITY,
            "HASHIBOT_PAIRING_CODE": "1234567890",
            # Local installation must not reject a previously paired restart
            # because the original first-pair deadline has passed.
            "HASHIBOT_PAIRING_EXPIRES_AT": "2000-01-01T00:00:00Z",
            "MT5_EXPECTED_ENVIRONMENT": "demo",
            "MT5_DATA_ONLY": "false",
            "MT5_MARKET_DATA_FEED_ID": "",
            "MT5_TERMINAL_PATH": self.terminal.as_posix(),
            "MT5_NEWS_CONTEXT_PATH": "AUTO",
            "MT5_PORTABLE": "false",
            "MT5_ALLOW_LIVE_EXECUTION": "false",
            "ALLOW_OFFLINE_TEST_MODE": "false",
            "HASHIBOT_GOLD_TURBO_ENABLED": "false",
        }

    def check_configuration(self):
        self.env_path.write_text(
            "# Synthetic offline account package\n"
            + "\n".join(f"{key}={json.dumps(value)}" for key, value in self.values.items())
            + "\n",
            encoding="utf-8",
        )
        environment = {
            key: value
            for key, value in os.environ.items()
            if not key.startswith(("MT5_", "SUPABASE_", "HASHIBOT_"))
            and key not in {
                "BRIDGE_ID", "ALLOW_OFFLINE_TEST_MODE", "POLL_INTERVAL_SECONDS",
                "IDLE_POLL_MAX_INTERVAL_SECONDS", "PROTECTION_INTERVAL_SECONDS",
                "HEARTBEAT_INTERVAL_SECONDS", "STATE_SYNC_INTERVAL_SECONDS",
                "STATE_SYNC_MAX_INTERVAL_SECONDS", "SYMBOL_SYNC_INTERVAL_SECONDS",
                "MARKET_DATA_INTERVAL_SECONDS", "LOG_LEVEL",
            }
        }
        environment["MT5_ENV_FILE"] = str(self.env_path)
        environment["KEEP_LITERAL"] = "must-not-expand"
        code = """
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('package_configuration', sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
config = module.Config
try:
    config.validate(check_paths=True)
except ValueError as error:
    print(str(error))
    raise SystemExit(2)
assert config.BRIDGE_TOKEN == 'hbmt5_' + 'a' * 64
assert config.SUPABASE_SERVICE_ROLE_KEY == ''
assert config.PASSWORD is None and config.ACCOUNT_NUMBER is None
assert not config.ALLOW_LIVE_EXECUTION
assert not config.ALLOW_OFFLINE_TEST_MODE and not config.GOLD_TURBO_ENABLED
assert __import__('os').getenv('MT5_NEWS_CONTEXT_PATH') == 'AUTO'
print(json.dumps({'terminal': config.MT5_TERMINAL_PATH, 'data_only': config.DATA_ONLY,
                  'execution_account': config.CUSTOMER_EXECUTION_ACCOUNT_ID,
                  'expected_environment': config.EXPECTED_ENVIRONMENT}))
"""
        return subprocess.run(
            [sys.executable, "-c", code, str(PACKAGE / "config.py")],
            cwd=self.other_directory,
            env=environment,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )

    def test_generated_execution_package_loads_from_another_directory(self):
        result = self.check_configuration()
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        loaded = json.loads(result.stdout)
        self.assertEqual(loaded["terminal"], self.terminal.as_posix())
        self.assertEqual(loaded["execution_account"], IDENTITY)
        self.assertFalse(loaded["data_only"])
        self.assertEqual(loaded["expected_environment"], "demo")

    def test_scanner_package_requires_its_dedicated_purpose(self):
        self.values.update({
            "MT5_DATA_ONLY": "true", "MT5_MARKET_DATA_FEED_ID": "fixture-forex-feed",
            "HASHIBOT_EXECUTION_ACCOUNT_ID": "", "HASHIBOT_PAIRING_CODE": "",
            "HASHIBOT_PAIRING_EXPIRES_AT": "",
        })
        result = self.check_configuration()
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        loaded = json.loads(result.stdout)
        self.assertTrue(loaded["data_only"])
        self.assertEqual(loaded["execution_account"], "")
        self.values["HASHIBOT_EXECUTION_ACCOUNT_ID"] = IDENTITY
        rejected = self.check_configuration()
        self.assertEqual(rejected.returncode, 2)
        self.assertIn("DATA_ONLY_CONFIGURATION_REQUIRED", rejected.stdout)
        self.assertNotIn(SYNTHETIC_TOKEN, rejected.stderr + rejected.stdout)

    def test_missing_terminal_requires_owner_selection(self):
        self.values["MT5_TERMINAL_PATH"] = str(self.root / "missing" / "terminal64.exe")
        rejected = self.check_configuration()
        self.assertEqual(rejected.returncode, 2)
        self.assertIn("TERMINAL_NOT_FOUND", rejected.stdout)
        self.assertNotIn(SYNTHETIC_TOKEN, rejected.stderr + rejected.stdout)

    def test_public_example_cannot_authorize_an_account(self):
        self.values = dict(
            line.split("=", 1)
            for line in (PACKAGE / ".env.example").read_text().splitlines()
            if line and not line.lstrip().startswith("#")
        )
        for key in ("SUPABASE_URL", "MT5_BRIDGE_TOKEN", "MT5_ACCOUNT_ID", "MT5_OWNER_ID", "MT5_CREDENTIAL_REF"):
            self.assertEqual(self.values[key], "")
        self.assertNotIn("SUPABASE_SERVICE_ROLE_KEY", self.values)
        rejected = self.check_configuration()
        self.assertEqual(rejected.returncode, 2)
        self.assertIn("BRIDGE_CONFIGURATION_ERROR: missing", rejected.stdout)


if __name__ == "__main__":
    unittest.main()
