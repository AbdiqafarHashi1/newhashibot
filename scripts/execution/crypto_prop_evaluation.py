"""Drive one local CFT demo Evaluation through the existing account planner."""
from copy import deepcopy
import json
from pathlib import Path
import subprocess
from crypto_prop_admin import fingerprint, identifier, number, plan, select_profile, snapshot_check
from crypto_prop_profiles import selection

CAPITAL = 25_000
DAY = 86_400
KIND = "CFT_DEMO_EVALUATION"
PROGRAM = "CFT_2STEP"


def reconciled(s):
    return (s["settlement_complete"] and not s["positions"] and s["pending_orders"] == 0
            and s["gross_notional"] == 0 and s["balance"] == s["equity"] == s["liquidatable_equity"])


def clean_start(s, stage):
    if (s["provider_stage"] != stage or s["provider_status"] != "ACTIVE" or not reconciled(s)
            or s["balance"] != CAPITAL or s["day_open_balance"] != CAPITAL
            or s["closed_sequence"] != 0 or s["closed_since_cursor"]):
        raise ValueError("A reconciled, newly reset $25,000 demo stage is required")


def planner(s, now):
    return select_profile(None, dict(firm_profile=PROGRAM, account_stage=s["provider_stage"],
                                     expected_revision=0, snapshot=s), now)


def promotion(state, s, ack, now):
    previous = state["planner"]
    stage = previous["account_stage"]
    next_stage = "PHASE_2" if stage == "PHASE_1" else "COMPLETE"
    review = state["review"]
    if not review or state["status"] != "WAITING_PROVIDER" or not review["settled"]:
        raise ValueError("A booked and reconciled stage review is required")
    event_id = identifier(ack["id"])
    if (event_id in state["receipts"] or ack["challenge_id"] != state["challenge_id"]
            or ack["review_id"] != review["id"] or ack["from_stage"] != stage or ack["to_stage"] != next_stage
            or ack["from_account_id"] != previous["account_id"] or ack["to_account_id"] != s["account_id"]
            or type(ack["approved_at"]) is not int or not review["at"] <= ack["approved_at"] <= s["as_of"]
            or set(previous["pending_ids"]) - {review["id"]}):
        raise ValueError("Provider confirmation does not match the pending challenge review")
    if next_stage == "COMPLETE":
        if (s["provider_stage"] != stage or s["account_id"] != previous["account_id"]
                or s["provider_status"] != "PASSED" or not reconciled(s)
                or s["closed_sequence"] != previous["closed_sequence"] or s["closed_since_cursor"]
                or s["balance"] < CAPITAL*(1+selection(PROGRAM, stage)["eval_targets"][stage])):
            raise ValueError("A flat, passed Phase 2 statement is required")
        state["status"] = "COMPLETE"
    else:
        clean_start(s, next_stage)
        state["planner"] = planner(s, now)
        state["status"] = "TRADING"
    state["receipts"][event_id] = dict(ack)
    state["review"] = None


def certify_entries(state, request, orders, now):
    if "native_mt5" in request:
        state["native_mt5_required"] = True
    entries = [order for order in orders if order["action"] == "ENTRY"]
    if not entries or not state.get("native_mt5_required"):
        return []
    if not isinstance(request.get("native_mt5"), dict):
        raise ValueError("Enrolled Evaluation requires fresh native MT5 evidence for entries")
    runner = Path(__file__).with_name("crypto-prop-evaluation-mt5.ts").resolve()
    packet = dict(evidence=request["native_mt5"], snapshot=request["snapshot"], orders=entries,
                  market=request["market"], now=now*1000)
    try:
        child = subprocess.run(["node", "--import", "tsx", str(runner)], cwd=runner.parents[2],
                               input=json.dumps(packet, allow_nan=False), text=True, capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ValueError("Native MT5 certification runner unavailable") from exc
    if child.returncode:
        raise ValueError("Native MT5 certification rejected the batch: "+child.stderr.strip())
    return json.loads(child.stdout)


def evaluate(saved, request, now):
    """Return the new state and demo drafts. The CLI commits both under one file lock."""
    key = fingerprint(request)
    if saved is not None:
        if saved.get("kind") != KIND:
            raise ValueError("Use a dedicated Evaluation state file")
        if saved["last_request"] == key:
            return saved, saved["result"]
        if saved["status"] in ("COMPLETE", "STOPPED"):
            raise ValueError("Evaluation is terminal")
    revision = saved["revision"] if saved else 0
    if request["expected_revision"] != revision:
        raise ValueError("Evaluation revision changed")
    s = request["snapshot"]
    at = snapshot_check(s, now)
    challenge = identifier(s["challenge_id"])
    if (s["provider_program"] != PROGRAM or s["starting_balance"] != CAPITAL
            or s["provider_stage"] not in ("PHASE_1", "PHASE_2")
            or s["provider_status"] not in ("ACTIVE", "PASSED", "BREACHED")
            or type(s["settlement_complete"]) is not bool or type(s["provider_entries_allowed"]) is not bool
            or s["day_open_at"] != (at-300)//DAY*DAY+300):
        raise ValueError("CFT demo contract, entry permission and 00:05 UTC balance anchor are required")
    liquidation = number(s["liquidatable_equity"], 0)
    number(s["gross_notional"], 0)
    if bool(s["positions"]) != (s["gross_notional"] > 0):
        raise ValueError("Observed positions and gross notional disagree")
    ack = request.get("provider_confirmation")
    if saved is None:
        clean_start(s, "PHASE_1")
        state = dict(kind=KIND, challenge_id=challenge, planner=planner(s, now), status="TRADING",
                     review=None, receipts={}, started_at=at)
    else:
        if saved["challenge_id"] != challenge or at <= saved["as_of"]:
            raise ValueError("Challenge changed or snapshot timestamp did not advance")
        state = deepcopy(saved)
    native = state["planner"]
    same = s["account_id"] == native["account_id"] and s["provider_stage"] == native["account_stage"]
    orders = []
    if not same and not ack:
        raise ValueError("Unexpected account or stage without provider confirmation")
    if same and saved and s["day_open_at"] == saved["anchor_at"] and s["day_open_balance"] != saved["anchor_balance"]:
        raise ValueError("Provider opening balance changed within the trading day")
    # A provider breach can leave broker inventory pending liquidation. Keep observing it.
    if (state["status"] == "PROVIDER_STOPPING" or s["provider_status"] == "BREACHED"
            or s["equity"] < .90*CAPITAL or s["equity"] < .95*s["day_open_balance"]):
        if not same:
            raise ValueError("Loss evidence belongs to a different stage")
        state["status"] = "STOPPED" if reconciled(s) else "PROVIDER_STOPPING"
        reason = "PROVIDER_LOSS_LIMIT"
    elif ack is not None:
        promotion(state, s, ack, now)
        reason = "PROVIDER_CONFIRMED"
    else:
        stage = native["account_stage"]
        threshold = round(CAPITAL*(1+selection(PROGRAM, stage)["eval_targets"][stage]), 2)
        if state["status"] == "FLATTENING" and reconciled(s) and s["balance"] < threshold:
            state["status"] = "TRADING"
        if state["status"] == "TRADING" and liquidation >= threshold:
            state["status"] = "FLATTENING"
        if s["provider_status"] == "PASSED" and state["status"] != "WAITING_PROVIDER":
            raise ValueError("Reconcile the settled stage before applying provider confirmation")
        latched = state["status"] in ("FLATTENING", "WAITING_PROVIDER")
        payload = {**request, "expected_revision": native["revision"]}
        # A flat target is booked only after monetary, inventory and settlement reconciliation.
        payload["snapshot"] = {**s, "settlement_complete": reconciled(s), "daily_loss_fixed_basis": False}
        result = plan(native, payload, now, evaluation_target=latched)
        orders = result["orders"]
        reason = result["block_reason"] or state["status"]
        if native["static_locked"]:
            state["status"] = "STOPPED" if reconciled(s) and not native["pending_ids"] else "INTERNAL_STOPPING"
            reason = "INTERNAL_STATIC_GUARD"
        for order in orders:
            if order["action"] == "STAGE_REVIEW":
                state["status"], reason = "WAITING_PROVIDER", "STAGE_REVIEW"
                state["review"] = dict(id=order["id"], at=at, balance=s["balance"], settled=True)
        if state["review"]:
            state["review"]["settled"] = reconciled(s) and s["balance"] >= threshold
    state.update(revision=revision+1, as_of=at, last_request=key,
                 anchor_at=s["day_open_at"], anchor_balance=s["day_open_balance"])
    result = dict(mode="DEMO_PREVIEW", challenge_id=challenge, stage=state["planner"]["account_stage"],
                  status=state["status"], reason=reason, revision=state["revision"], review=state["review"],
                  orders=orders, dispatch_allowed=False)
    certificates = certify_entries(state, request, orders, now)
    if state.get("native_mt5_required"):
        result["native_mt5_certificates"] = certificates
    state["result"] = result
    return state, result
