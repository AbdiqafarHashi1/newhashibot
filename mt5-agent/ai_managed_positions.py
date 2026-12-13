"""Immutable AI management using only authenticated native positions/deals.

The existing bridge journal and account lease own persistence and serialization.
No model call or current AI entry policy is consulted while protecting a position.
"""
import hashlib
import math
import re
import time
from datetime import datetime, timezone


def _positive(value):
    return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value) and value > 0


def validate_ai_management(payload):
    if 'ai_management' not in payload:
        return None
    m = payload['ai_management']
    required = {'schema', 'opportunityId', 'planHash', 'kind', 'tp1Fraction', 'breakEvenAfterTp1', 'maxHoldingSeconds'}
    if (not isinstance(m, dict) or set(m) != required or m['schema'] != 'ai-execution-management/v1'
            or not isinstance(m['opportunityId'], str) or not re.fullmatch(r'[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}', m['opportunityId'])
            or not isinstance(m['planHash'], str) or not re.fullmatch(r'[0-9a-f]{64}', m['planHash'])
            or not _positive(m['maxHoldingSeconds']) or m['maxHoldingSeconds'] != int(m['maxHoldingSeconds']) or not 300 <= m['maxHoldingSeconds'] <= 86400
            or not _positive(m['tp1Fraction']) or type(m['breakEvenAfterTp1']) is not bool or payload.get('maximum_holding_seconds') != m['maxHoldingSeconds']
            or payload.get('ai_market') not in ('crypto', 'forex')
            or payload.get('trailing_policy') is not None or payload.get('cell47_runner') is not None):
        raise RuntimeError('MT5_AI_MANAGEMENT_CONTRACT_MISMATCH')
    children, quantity = payload.get('native_child_orders'), payload.get('quantity')
    if not _positive(quantity) or not isinstance(children, list):
        raise RuntimeError('MT5_AI_CHILDREN_REQUIRED')
    if m['kind'] == 'FULL_TARGET':
        if m['tp1Fraction'] != 1 or m['breakEvenAfterTp1'] or len(children) != 1 or payload.get('take_profit_1') != payload.get('take_profit_2'):
            raise RuntimeError('MT5_AI_FULL_TARGET_MISMATCH')
    elif (m['kind'] != 'TP1_THEN_RUNNER' or not _positive(m['tp1Fraction']) or m['tp1Fraction'] >= 1
            or len(children) != 2 or payload.get('take_profit_1') == payload.get('take_profit_2')
            or abs(float(children[0]['quantity']) - quantity*m['tp1Fraction']) > 1e-9
            or abs(float(children[1]['quantity']) - quantity*(1-m['tp1Fraction'])) > 1e-9):
        raise RuntimeError('MT5_AI_RUNNER_FRACTION_MISMATCH')
    return m


def ai_crypto_entry(payload):
    """Only the authenticated source-bound AI command carries market identity."""
    if 'ai_management' not in payload:
        return False
    validate_ai_management(payload)
    return payload.get('certified') is True and payload.get('ai_market') == 'crypto' and bool(payload.get('execution_plan_id'))


def _result(record, event):
    record['result'] = {
        'success': True, 'lifecycle_event': event, 'children': record['legs'],
        'ai_management': record['payload']['ai_management'],
        'management_receipts': record.setdefault('ai_management_receipts', {}),
        'management': record.get('management'),
        'provider_position_ids': [leg['position_id'] for leg in record['legs'] if leg.get('position_id')],
        'execution_plan_id': record['payload'].get('execution_plan_id'),
        'native_observed_at': record.get('native_observed_at'),
        'position_observations': record.get('position_observations', []),
        'exit_observations': record.get('exit_observations', []),
    }


def _deals(manager, leg):
    rows = manager.client.position_deals(leg.get('position_identifier', leg['position_id']))
    if not isinstance(rows, list):
        raise RuntimeError('MT5_AI_NATIVE_DEALS_UNAVAILABLE')
    seen, output = set(), []
    for row in rows:
        if str(row.get('position_id')) != str(leg.get('position_identifier', leg['position_id'])):
            raise RuntimeError('MT5_AI_DEAL_POSITION_MISMATCH')
        if not row.get('is_exit'):
            continue
        ticket = str(row.get('ticket') or '')
        if (not ticket or ticket in seen or not _positive(row.get('volume'))
                or not _positive(row.get('price')) or not _positive(row.get('time'))):
            raise RuntimeError('MT5_AI_EXIT_RECEIPT_INVALID')
        seen.add(ticket)
        output.append(row)
    return output


def _close(manager, path, record, leg, position, reason):
    """Reconcile each exact-ticket close before another request for the remainder."""
    commands = record.setdefault('ai_management_receipts', {})
    previous = [(key, item) for key, item in commands.items() if item.get('action') == 'CLOSE' and item.get('position_id') == leg['position_id']]
    if previous:
        key, last = previous[-1]
        receipt = last.get('receipt') or {}
        if last['state'] != 'TERMINAL':
            order_id = receipt.get('provider_order_id')
            if not order_id or not callable(getattr(manager.client, 'managed_order_status', None)):
                return
            observed = manager.client.managed_order_status(str(order_id))
            if (not observed or observed.get('symbol') != leg['symbol'] or str(observed.get('position_id')) != leg.get('position_identifier', leg['position_id'])
                    or observed.get('comment') != last['comment']):
                return
            last['order_observation'] = observed
            if observed.get('terminal') is not True:
                manager._save(path, record)
                return
            last['state'] = 'TERMINAL'
            manager._save(path, record)
        if time.time() - last['requested_at'] < 5:
            return
    key = 'close:' + leg['position_id'] + ':' + str(len(previous))
    comment = 'hbai:' + hashlib.sha256((str(record['command_id']) + ':' + key).encode()).hexdigest()[:24]
    command = commands[key] = {'action': 'CLOSE', 'state': 'REQUESTED', 'requested_at': time.time(), 'position_id': leg['position_id'],
                               'quantity': float(position['quantity']), 'reason': reason, 'comment': comment}
    manager._save(path, record)
    try:
        command['receipt'] = manager.client.close_position(leg['position_id'], volume=float(position['quantity']), close_comment=comment)
        command['state'] = 'ACKNOWLEDGED' if command['receipt'].get('success') else 'UNCERTAIN'
    except Exception as error:
        command['state'], command['error'] = 'UNCERTAIN', type(error).__name__
    manager._save(path, record)


def _modify(manager, path, record, leg, position, stop, reason):
    key = ('be:' if reason == 'BREAK_EVEN' else 'repair:') + leg['position_id']
    commands = record.setdefault('ai_management_receipts', {})
    old = commands.get(key)
    if old and time.time() - old.get('requested_at', 0) < 5:
        return
    command = commands[key] = {'action': reason, 'state': 'REQUESTED', 'position_id': leg['position_id'],
                               'stop': stop, 'target': leg['tp'], 'requested_at': time.time(),
                               'previous_stop': position.get('sl'), 'attempts': (old or {}).get('attempts', 0)+1}
    manager._save(path, record)
    # MT5 SLTP updates the protection in one native request. Never remove SL first.
    try:
        command['receipt'] = manager.client.modify_position(leg['position_id'], sl=stop, tp=leg['tp'])
        observed = manager._position(leg, manager.client.get_positions())
        side = 1 if leg['side'].lower() == 'buy' else -1
        if observed and _positive(observed.get('sl')) and side*(float(observed['sl'])-stop) >= -1e-8 and abs(float(observed.get('tp') or 0)-float(leg['tp'])) < 1e-8:
            command['state'], command['verified_at'], command['readback'] = 'VERIFIED', time.time(), observed
        else:
            command['state'] = 'READBACK_PENDING'
    except Exception as error:
        command['state'], command['error'] = 'UNCERTAIN', type(error).__name__
    manager._save(path, record)


def monitor_ai_positions(manager, path, record):
    m = validate_ai_management(record['payload'])
    if not m:
        raise RuntimeError('MT5_AI_MANAGEMENT_REQUIRED')
    positions = manager.client.get_positions()
    legs, exits, live = record['legs'], {}, {}
    incomplete, unresolved = False, False
    for leg in legs:
        position = manager._position(leg, positions)
        if position:
            quantity, entry, opened = float(position['quantity']), float(position['entry_price']), float(position.get('time') or leg.get('opened_at') or 0)
            if not all(_positive(v) for v in [quantity, entry, opened]) or opened > time.time()+5 or quantity > float(leg['quantity'])+1e-9:
                raise RuntimeError('MT5_AI_POSITION_IDENTITY_INVALID')
            leg['position_id'] = str(position['ticket'])
            leg['position_identifier'] = str(position.get('identifier', position['ticket']))
            leg.setdefault('entry_price', entry)
            leg.setdefault('opened_at', opened)
            if 'filled_quantity' not in leg:
                native = manager.client.position_deals(leg['position_identifier'])
                side_type = 0 if leg['side'].lower() == 'buy' else 1
                fills = [d for d in native if d.get('entry') == 0 and str(d.get('position_id')) == leg['position_identifier']
                         and d.get('comment') == leg['comment'] and d.get('symbol') == leg['symbol'] and d.get('type') == side_type]
                if not fills or not all(_positive(d.get('volume')) and _positive(d.get('price')) and _positive(d.get('time')) for d in fills):
                    raise RuntimeError('MT5_AI_ENTRY_FILL_RECEIPTS_REQUIRED')
                filled = sum(d['volume'] for d in fills)
                if filled < quantity-1e-9 or filled > float(leg['quantity'])+1e-9:
                    raise RuntimeError('MT5_AI_ENTRY_OVERFILL')
                leg.update(filled_quantity=filled,entry_price=sum(d['volume']*d['price'] for d in fills)/filled,opened_at=min(d['time'] for d in fills))
            live[leg['position_id']] = position
        if not leg.get('position_id'):
            # A lost acknowledgement can be recovered from the exact native entry
            # comment. An absent history row never authorizes another entry send.
            history = manager.client.get_history()
            if not isinstance(history, list):
                raise RuntimeError('MT5_AI_ENTRY_HISTORY_UNAVAILABLE')
            fills = [d for d in history if d.get('comment') == leg['comment'] and d.get('symbol') == leg['symbol'] and d.get('entry') == 0 and d.get('type') == (0 if leg['side'].lower() == 'buy' else 1)]
            ids = {str(d.get('position_id')) for d in fills if d.get('position_id')}
            if fills and len(ids) == 1 and all(_positive(d.get('volume')) and _positive(d.get('price')) and _positive(d.get('time')) for d in fills):
                qty = sum(d['volume'] for d in fills)
                if qty > float(leg['quantity'])+1e-9:
                    raise RuntimeError('MT5_AI_ENTRY_OVERFILL')
                leg.update(position_id=next(iter(ids)), position_identifier=next(iter(ids)), filled_quantity=qty,
                           entry_price=sum(d['price']*d['volume'] for d in fills)/qty, opened_at=min(d['time'] for d in fills))
            else:
                incomplete = True
                # NEW is durably recorded before the send loop and has never
                # been submitted. Other states require native reconciliation.
                if leg.get('state') != 'NEW':
                    unresolved = True
                continue
        deals = _deals(manager, leg)
        exits[leg['position_id']] = deals
        exited = sum(d['volume'] for d in deals)
        remaining = float(live.get(leg['position_id'], {}).get('quantity') or 0)
        if abs(exited + remaining - float(leg['filled_quantity'])) > 1e-8:
            raise RuntimeError('MT5_AI_POSITION_VOLUME_UNRECONCILED')
        if abs(float(leg['filled_quantity']) - float(leg['quantity'])) > 1e-9:
            incomplete = True
    record['native_observed_at'] = datetime.fromtimestamp(time.time(), timezone.utc).isoformat()
    record['position_observations'] = [{'position_id':str(p['ticket']),'position_identifier':str(p.get('identifier',p['ticket'])),
                                        'symbol':p['symbol'],'side':p['side'].upper(),'quantity':p['quantity'],
                                        'entry_price':p['entry_price'],'opened_at':datetime.fromtimestamp(float(p['time']),timezone.utc).isoformat()}
                                       for p in live.values()]
    record['exit_observations'] = [deal for values in exits.values() for deal in values]
    manager._save(path, record)
    if incomplete and live:
        record['management'] = {'reason': 'PARTIAL_ENTRY', 'state': 'CLOSE_PENDING'}
    for leg in legs:
        position = live.get(leg.get('position_id'))
        if not position:
            continue
        deadline = float(leg['opened_at']) + m['maxHoldingSeconds']
        if time.time() >= deadline:
            record['management'] = {'reason': 'MAXIMUM_HOLD', 'deadline_at': deadline, 'state': 'CLOSE_PENDING'}
        if record.get('management'):
            _close(manager, path, record, leg, position, record['management']['reason'])
    first = legs[0]
    tp1_done = m['kind'] == 'TP1_THEN_RUNNER' and first.get('position_id') and first['position_id'] not in live and abs(sum(d['volume'] for d in exits.get(first['position_id'], []) if d.get('is_tp_exit')) - float(first['filled_quantity'])) < 1e-8
    if tp1_done:
        record.setdefault('ai_management_receipts', {})['tp1_fill'] = {'state': 'VERIFIED', 'action': 'TP1_FILL', 'position_id': first['position_id'], 'deals': exits[first['position_id']]}
    event = 'TP1_FILLED' if tp1_done else 'PROTECTION_CONFIRMED'
    for leg in legs:
        position = live.get(leg.get('position_id'))
        if not position:
            continue
        side = 1 if leg['side'].lower() == 'buy' else -1
        current_stop = float(position.get('sl') or 0)
        target = float(leg['sl'])
        reason = 'PROTECTION_REPAIR'
        if tp1_done and m['breakEvenAfterTp1'] and leg is legs[-1] and not record.get('management'):
            spec = manager.client.get_symbol_info(record['payload']['symbol'])
            tick = float(spec.get('tick_size') or 0) if spec else 0
            if not _positive(tick):
                raise RuntimeError('MT5_AI_TICK_SIZE_REQUIRED')
            entry = float(leg['entry_price'])
            target = (math.ceil(entry/tick-1e-9) if side == 1 else math.floor(entry/tick+1e-9))*tick
            reason = 'BREAK_EVEN'
            price = float(position.get('current_price') or 0)
            if not _positive(price):
                raise RuntimeError('MT5_AI_CURRENT_PRICE_REQUIRED')
            if side*(price-target) <= 0:
                record['management'] = {'reason': 'BREAK_EVEN_GAP', 'state': 'CLOSE_PENDING'}
                _close(manager, path, record, leg, position, 'BREAK_EVEN_GAP')
                continue
        safer = max(current_stop, target) if side == 1 else min(current_stop, target) if current_stop else target
        needs_repair = not current_stop or side*(current_stop-target) < -1e-8 or abs(float(position.get('tp') or 0)-float(leg['tp'])) > 1e-8
        if needs_repair:
            _modify(manager, path, record, leg, position, safer, reason)
            observed = manager._position(leg, manager.client.get_positions())
            if not observed or not _positive(observed.get('sl')) or side*(float(observed['sl'])-target) < -1e-8 or abs(float(observed.get('tp') or 0)-float(leg['tp'])) > 1e-8:
                leg.setdefault('ai_protection_incident_at', time.time())
                event = 'PROTECTION_MISSING'
                if time.time()-leg['ai_protection_incident_at'] >= 30:
                    record['management'] = {'reason': 'PROTECTION_FAILURE', 'state': 'CLOSE_PENDING'}
                    _close(manager, path, record, leg, position, 'PROTECTION_FAILURE')
                continue
        leg.pop('ai_protection_incident_at', None)
        if reason == 'BREAK_EVEN':
            event = 'BREAKEVEN_CONFIRMED'
            record.setdefault('ai_management_receipts', {}).setdefault('be:'+leg['position_id'], {'action':'BREAK_EVEN','state':'VERIFIED','position_id':leg['position_id'],'stop':target,'verified_at':time.time(),'readback':position})
    if not live and not unresolved:
        known_legs = [leg for leg in legs if leg.get('position_id')]
        all_exited = bool(known_legs) and all(abs(sum(d['volume'] for d in exits.get(leg['position_id'], []))-float(leg['filled_quantity'])) < 1e-8 for leg in known_legs)
        if all_exited:
            last = legs[-1]
            target_done = bool(last.get('position_id')) and abs(sum(d['volume'] for d in exits[last['position_id']] if d.get('is_tp_exit'))-float(last['filled_quantity'])) < 1e-8
            # The single-target account exit stays a full target, never a fake runner milestone.
            reason = record.get('management', {}).get('reason') or ('FULL_TARGET' if target_done and m['kind']=='FULL_TARGET' else 'TP2' if target_done else 'NATIVE_EXIT')
            record['management'] = {'reason':reason,'state':'CLOSED'}
            record['completed'] = True
            record.setdefault('ai_management_receipts', {})['close_fills'] = {'action':'CLOSE_FILLS','state':'VERIFIED','reason':reason,'deals':[d for values in exits.values() for d in values]}
            event = 'TP2_FILLED' if target_done and m['kind']=='TP1_THEN_RUNNER' else 'POSITION_CLOSED'
    elif record.get('management'):
        event = 'RECONCILIATION_STARTED'
    elif incomplete:
        event = 'SUBMISSION_UNCERTAIN'
    _result(record, event)
    record.pop('ai_reconciliation_error', None)
    manager._save(path, record)
    # A receipt can change while the lifecycle label does not. Publish the exact
    # evidence version once, retrying a failed cloud acknowledgement on restart.
    import json
    digest = hashlib.sha256(json.dumps(record['result'], sort_keys=True, allow_nan=False).encode()).hexdigest()
    if record.get('reported_ai_receipt') != digest and manager.cloud.ack_command(record['command_id'], True, result_data=record['result']):
        record['reported_ai_receipt'], record['reported_lifecycle'] = digest, event
        manager._save(path, record)
