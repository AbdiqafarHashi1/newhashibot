import json
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from time import time
from unittest.mock import patch

from paths import ROOT
sys.path.insert(0, str(ROOT/"scripts/execution"))
from crypto_prop_evaluation import DAY, evaluate
from crypto_prop_2step_signals import DONCHIAN, Signal


START = 1735732800


def observation(at, stage="PHASE_1", account="one", **updates):
    return dict(dict(environment="DEMO", account_id=account, challenge_id="purchase1", provider_program="CFT_2STEP",
                     provider_stage=stage, provider_status="ACTIVE", as_of=at, positions=[], gross_notional=0,
                     starting_balance=25000, balance=25000, equity=25000, liquidatable_equity=25000,
                     day_open_balance=25000, day_open_at=(at-300)//DAY*DAY+300, booked_month_profit=0,
                     closed_sequence=0, closed_since_cursor=[], pending_orders=0, ack_ids=[],
                     provider_entries_allowed=True, settlement_complete=True), **updates)


def step(state, snapshot, **extra):
    return evaluate(state, dict(expected_revision=state["revision"] if state else 0,
                                snapshot=snapshot, **extra), snapshot["as_of"])


def balance(amount):
    return dict(balance=amount, equity=amount, liquidatable_equity=amount)


def approval(state, new_account, next_stage, at):
    return dict(id="confirmed-"+next_stage, challenge_id=state["challenge_id"], review_id=state["review"]["id"],
                from_account_id=state["planner"]["account_id"], to_account_id=new_account,
                from_stage=state["planner"]["account_stage"], to_stage=next_stage, approved_at=at)


POSITION = dict(position_id="p1", venue_symbol="BTCUSD", symbol="BTCUSDT", side="long", quantity=1)


class DemoEvaluationTests(unittest.TestCase):
    def test_full_cycle_uses_separate_flat_provider_confirmations_and_no_funded_entry(self):
        state, _ = step(None, observation(START))
        state, res = step(state, observation(START+1, **balance(27000)))
        self.assertEqual((res["status"], res["orders"][0]["action"]), ("WAITING_PROVIDER", "STAGE_REVIEW"))
        request = dict(expected_revision=2, snapshot=observation(START+2, "PHASE_2", "two"),
                       provider_confirmation=approval(state, "two", "PHASE_2", START+2))
        new, result = evaluate(state, request, START+2)
        self.assertEqual((result["stage"], result["status"], result["orders"]), ("PHASE_2", "TRADING", []))
        self.assertEqual(evaluate(json.loads(json.dumps(new)), request, START+100), (new, result))
        new, res = step(new, observation(START+3, "PHASE_2", "two", **balance(26249.99)))
        self.assertEqual(res["status"], "TRADING")
        new, res = step(new, observation(START+4, "PHASE_2", "two", **balance(26250)))
        self.assertEqual(res["status"], "WAITING_PROVIDER")
        new, res = step(new, observation(START+5, "PHASE_2", "two", provider_status="PASSED", **balance(26250)),
                        provider_confirmation=approval(new, "two", "COMPLETE", START+5))
        self.assertEqual((res["status"], res["orders"], res["dispatch_allowed"]), ("COMPLETE", [], False))
        self.assertEqual(len(new["receipts"]), 2)

    def test_floating_target_partial_close_and_settled_shortfall(self):
        state, _ = step(None, observation(START))
        marked = dict(positions=[POSITION], gross_notional=70000, equity=27060, liquidatable_equity=27001)
        state, res = step(state, observation(START+1, **marked))
        close_id = res["orders"][0]["id"]
        self.assertTrue(res["orders"][0]["reduce_only"])
        self.assertFalse(res["orders"][0]["dispatch_allowed"])
        state, res = step(state, observation(START+2, **{**marked, "liquidatable_equity": 26890}))
        self.assertEqual(res["reason"], "RECONCILIATION_PENDING")
        state, res = step(state, observation(START+3, **{**marked, "positions": [{**POSITION, "quantity": .4}],
                                                       "gross_notional": 28000, "ack_ids": [close_id]}))
        self.assertEqual(res["orders"][0]["quantity"], .4)
        state, res = step(state, observation(START+4, settlement_complete=False, **balance(26990),
                                            ack_ids=[res["orders"][0]["id"]]))
        self.assertEqual(res["status"], "FLATTENING")
        state, res = step(state, observation(START+5, **balance(26990)))
        self.assertEqual(res["status"], "TRADING")
        self.assertIsNone(res["review"])

    def test_wrong_program_stage_day_snapshot_and_unconfirmed_reset(self):
        state, _ = step(None, observation(START))
        for bad in (dict(environment="LIVE"), dict(day_open_at=START//DAY*DAY), dict(day_open_balance=25100),
                    dict(challenge_id="other"), dict(provider_stage="PHASE_2"), dict(provider_entries_allowed=None),
                    dict(gross_notional=10000), dict(starting_balance=50000)):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                step(state, observation(START+1, **bad))
        state, _ = step(state, observation(START+1, **balance(27005)))
        ack = approval(state, "two", "PHASE_2", START+2)
        for changes in (dict(from_account_id="wrong"), dict(approved_at=START), dict(review_id="old")):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                step(state, observation(START+2, "PHASE_2", "two"), provider_confirmation={**ack, **changes})
        with self.assertRaises(ValueError):
            step(state, observation(START+2, "PHASE_2", "two", pending_orders=1), provider_confirmation=ack)

    def test_review_remains_locked_on_corrected_balance_and_missing_ack(self):
        state, _ = step(None, observation(START))
        state, res = step(state, observation(START+1, **balance(27001)))
        state, res = step(state, observation(START+2, **balance(26999), ack_ids=[res["orders"][0]["id"]]), market={})
        self.assertEqual((res["status"], res["orders"]), ("WAITING_PROVIDER", []))
        with self.assertRaisesRegex(ValueError, "reconciled stage review"):
            step(state, observation(START+3, "PHASE_2", "two"),
                 provider_confirmation=approval(state, "two", "PHASE_2", START+3))

    def test_entry_uses_selected_planner_and_respects_provider_permission(self):
        signal = Signal("BTCUSDT", DONCHIAN, 1, 2, True)
        quote = dict(BTCUSDT=dict(observed_at=START+5, venue_symbol="BTCUSD.demo", reference=100))
        for allowed in (False, True):
            state, _ = step(None, observation(START))
            with patch("crypto_prop_admin.confirmed_signals", return_value=([signal], {}, {"o": 100, "c": 100})):
                _, result = step(state, observation(START+5, provider_entries_allowed=allowed),
                                 quotes=quote, market={"fixture": True})
            self.assertEqual(len(result["orders"]), int(allowed))
            if allowed:
                draft = result["orders"][0]
                self.assertEqual((draft["execution_mode"], draft["action"], draft["risk_fraction"]),
                                 ("DEMO_PREVIEW", "ENTRY", .0165))
                self.assertEqual(draft["exit_policy"]["target_fraction"], .5)
                self.assertFalse(draft["dispatch_allowed"])

    def test_reset_minute_and_official_firm_loss(self):
        reset = START//DAY*DAY + DAY + 300
        state, _ = step(None, observation(reset-1))
        state, res = step(state, observation(reset, day_open_balance=25400, equity=24129, liquidatable_equity=24120,
                                             positions=[POSITION], gross_notional=30000))
        self.assertEqual((res["status"], res["orders"]), ("PROVIDER_STOPPING", []))
        state, res = step(state, observation(reset+1, day_open_balance=25400, **balance(24120)))
        self.assertEqual(res["status"], "STOPPED")

    def test_existing_cli_persists_replay_and_rejects_other_planner_modes(self):
        with TemporaryDirectory() as folder:
            account = Path(folder)/"account.json"
            cmd = [sys.executable, str(ROOT/"scripts/execution/crypto_prop_admin.py"), "--state", str(account)]
            now = int(time())
            data = json.dumps(dict(expected_revision=0, snapshot=observation(now)))
            first = subprocess.run(cmd+["evaluation"], input=data, text=True, capture_output=True, check=True)
            second = subprocess.run(cmd+["evaluation"], input=data, text=True, capture_output=True, check=True)
            self.assertEqual(first.stdout, second.stdout)
            self.assertEqual(json.loads(account.read_bytes())["revision"], 1)
            self.assertIn("Use the evaluation command", subprocess.run(cmd+["plan"], input=data, text=True,
                                                                      capture_output=True).stderr)
