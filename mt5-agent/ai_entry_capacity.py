"""Final native NEW_ENTRY inventory check. Management never calls this gate."""
import math
import time
from datetime import datetime
from config import Config


def _time(value):
    try:
        return datetime.fromisoformat(str(value).replace('Z', '+00:00')).timestamp()
    except (ValueError, TypeError):
        return float('nan')


def _integer(value):
    return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value) and value == int(value) and value >= 0


def assert_ai_capacity_fresh(proof, now=None):
    now = time.time() if now is None else now
    if not isinstance(proof, dict) or proof.get('schema') != 'ai-native-entry-capacity/v1':
        raise RuntimeError('MT5_AI_CAPACITY_RECEIPT_REQUIRED')
    issued, expires = _time(proof.get('issuedAt')), _time(proof.get('expiresAt'))
    if not math.isfinite(issued) or not math.isfinite(expires) or issued > now or expires <= now or now-issued > 30:
        raise RuntimeError('MT5_AI_CAPACITY_RECEIPT_EXPIRED')


def assert_ai_entry_capacity(payload, positions, orders, now=None):
    if 'ai_management' not in payload:
        return
    proof = payload.get('ai_capacity')
    assert_ai_capacity_fresh(proof, now)
    if (proof.get('executionPlanId') != payload.get('execution_plan_id') or proof.get('decisionId') != payload.get('phase_d_decision_id')
            or proof.get('accountId') != payload.get('execution_account_id') or proof.get('customerId') != Config.OWNER_ID
            or proof.get('nativeAccountId') != Config.ACCOUNT_ID or proof.get('providerSymbol') != payload.get('symbol')
            or proof.get('provider') not in ('MT5_PERSONAL', 'MT5_PROP')):
        raise RuntimeError('MT5_AI_CAPACITY_SCOPE_MISMATCH')
    expected = proof.get('expectedPositions')
    if not isinstance(expected, list) or not isinstance(positions, list) or not isinstance(orders, list) or orders:
        raise RuntimeError('MT5_AI_NATIVE_CAPACITY_INVENTORY_REQUIRED')
    children = payload.get('native_child_orders')
    required = 2 if payload['ai_management'].get('kind') == 'TP1_THEN_RUNNER' else 1
    maximum, reserved = proof.get('maximumPositions'), proof.get('reservedPhysicalPositions')
    if (not _integer(maximum) or maximum <= 0 or not _integer(reserved) or proof.get('physicalPositionsRequired') != required
            or not isinstance(children, list) or len(children) != required or len(positions)+reserved+required > maximum):
        raise RuntimeError('MT5_AI_PHYSICAL_POSITION_CAPACITY_REACHED')
    ids = {str(p.get('ticket')) for p in positions}
    if len(positions) != len(expected) or len(ids) != len(positions):
        raise RuntimeError('MT5_AI_NATIVE_CAPACITY_CHANGED')
    for old in expected:
        found = [p for p in positions if str(p.get('ticket')) == old.get('ticket_or_id')]
        if len(found) != 1:
            raise RuntimeError('MT5_AI_NATIVE_CAPACITY_CHANGED')
        actual = found[0]
        if actual.get('symbol') != old.get('symbol') or str(actual.get('side')).upper() != old.get('side'):
            raise RuntimeError('MT5_AI_NATIVE_CAPACITY_CHANGED')
        for native, key in [('quantity', 'quantity'), ('entry_price', 'entry_price'), ('sl', 'stop_loss')]:
            a, b = actual.get(native), old.get(key)
            if a is None or b is None or isinstance(a, bool) or isinstance(b, bool) or not isinstance(a, (int, float)) or not isinstance(b, (int, float)) or not math.isfinite(a) or not math.isfinite(b) or abs(a-b) > max(1,abs(a),abs(b))*1e-9:
                raise RuntimeError('MT5_AI_NATIVE_CAPACITY_CHANGED')
    if any(p.get('symbol') == payload.get('symbol') for p in positions):
        raise RuntimeError('MT5_AI_SYMBOL_ALREADY_EXPOSED')
