"""Execute one approved protected plan once; retain native protection and manage its runner.

The journal contains no credentials. An uncertain send is never automatically repeated.
Only source-confirmed TP1 exits allow breakeven on that plan's exact remaining ticket.
"""
import hashlib
import json
import math
import os
import time
from pathlib import Path
from config import Config
from cell47_runner import closed_runner_bars, next_runner_stop, validate_runner
from atr_trailing import validate_policy, closed_atr, next_stop
from ai_managed_positions import validate_ai_management, monitor_ai_positions
from ai_entry_capacity import assert_ai_entry_capacity, assert_ai_capacity_fresh


class ManagedPositions:
    def __init__(self, client, cloud, directory=None):
        self.client, self.cloud = client, cloud
        scope = hashlib.sha256(f"{Config.OWNER_ID}:{Config.ACCOUNT_ID}:{Config.BRIDGE_ID}".encode()).hexdigest()[:24]
        self.directory = Path(directory or os.getenv('HASHIBOT_STATE_DIR', 'hashibot-state')) / scope

    def _scope(self):
        info = self.client.get_account_info()
        if Config.DATA_ONLY or (info.get('environment') != 'demo' and not (info.get('environment') == 'live' and Config.ALLOW_LIVE_EXECUTION)) or info.get('login') != Config.ACCOUNT_NUMBER or info.get('server') != Config.SERVER:
            raise RuntimeError('MANAGED_POSITION_TERMINAL_SCOPE_REQUIRED')
        return info

    def has_pending_management(self):
        """Idle backoff needs completed, acknowledged journals, not just flat positions."""
        if not self.directory.exists():
            return False
        if next(self.directory.glob('*.pending'), None) is not None:
            return True
        for path in self.directory.glob('*.json'):
            record = json.loads(path.read_text())
            result = record.get('result')
            if record.get('completed') is not True or not isinstance(result, dict):
                return True
            if 'ai_management' in record.get('payload', {}):
                digest = hashlib.sha256(json.dumps(result, sort_keys=True, allow_nan=False).encode()).hexdigest()
                if record.get('reported_ai_receipt') != digest:
                    return True
            elif not result.get('lifecycle_event') or record.get('reported_lifecycle') != result['lifecycle_event']:
                return True
        return False

    def _save(self, path, value):
        if value.get('payload', {}).get('ai_management') and isinstance(value.get('result'), dict):
            value['result']['ai_management'] = value['payload']['ai_management']
            value['result']['management_receipts'] = value.setdefault('ai_management_receipts', {})
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix('.pending')
        with open(temporary, 'w', encoding='utf8') as stream:
            json.dump(value, stream, allow_nan=False)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)

    def _position(self, leg, positions):
        rows = [p for p in positions if p['comment'] == leg['comment'] and p['symbol'] == leg['symbol'] and p['side'].lower() == leg['side'].lower()]
        if len(rows) > 1:
            raise RuntimeError('AMBIGUOUS_MANAGED_POSITION')
        if rows and leg.get('position_id') and str(rows[0]['ticket']) != str(leg['position_id']):
            raise RuntimeError('MANAGED_POSITION_ID_CHANGED')
        return rows[0] if rows else None

    def execute(self, command_id, payload):
        account = self._scope()
        runner = validate_runner(payload)
        ai = validate_ai_management(payload)
        children = payload.get('native_child_orders')
        single = isinstance(children, list) and len(children) == 1 and (runner or payload.get('take_profit_1') == payload.get('take_profit_2')) and children[0].get('role') == 'ENTRY_TP2'
        if not payload.get('certified') or not isinstance(children, list) or not (single or len(children) == 2):
            raise RuntimeError('CERTIFIED_PROTECTED_PLAN_REQUIRED')
        if not runner and not single and account.get('hedging') is not True:
            raise RuntimeError('MT5_TWO_TARGETS_REQUIRE_HEDGING')
        holding = payload.get('maximum_holding_seconds')
        if holding is not None and (isinstance(holding,bool) or not isinstance(holding,(int,float)) or not math.isfinite(holding) or holding != int(holding) or not 60 <= holding <= 30*86400):
            raise RuntimeError('CERTIFIED_HOLDING_LIMIT_INVALID')
        if payload.get('trailing_policy') is not None:
            validate_policy(payload['trailing_policy'])
            # _scope already checked this terminal's identity and live permission.
            if holding != 86400 or not single:
                raise RuntimeError('MT5_TRAILING_CONTRACT_REQUIRED')
        quantity = float(payload['quantity'])
        if not math.isfinite(quantity) or quantity <= 0 or abs(sum(float(c['quantity']) for c in children) - quantity) > 1e-9:
            raise RuntimeError('CHILD_APPROVED_QUANTITY_MISMATCH')
        legs = []
        for index, child in enumerate(children):
            if child.get('action','market') != 'market':
                raise RuntimeError('MT5_AUTOMATIC_MARKET_ENTRY_REQUIRED')
            if child.get('role') != ('ENTRY_TP2' if single or index == 1 else 'ENTRY_TP1') or child['symbol'] != payload['symbol'] or child['side'].upper() != payload['side'] or float(child['sl']) != float(payload['stop_loss']) or float(child['tp']) != float(payload['take_profit_2' if single or index == 1 else 'take_profit_1']):
                raise RuntimeError('CHILD_PROTECTION_LINEAGE_MISMATCH')
            if not all(math.isfinite(float(child[k])) and float(child[k]) > 0 for k in (('quantity','sl') if runner else ('quantity','sl','tp'))):
                raise RuntimeError('INVALID_CHILD_PLAN')
            spec = self.client.get_symbol_info(child['symbol'])
            if not spec or abs(self.client.normalize_volume(float(child['quantity']), spec['volume_min'], spec['volume_max'], spec['volume_step']) - float(child['quantity'])) > 1e-9:
                raise RuntimeError('CHILD_VOLUME_NOT_PROVIDER_EXACT')
            if runner:
                half = float(child['quantity']) / 2
                if half < spec['volume_min'] or abs(self.client.normalize_volume(half,spec['volume_min'],spec['volume_max'],spec['volume_step'])-half)>1e-9:
                    raise RuntimeError('CELL47_EXACT_PARTIAL_LOTS_REQUIRED')
            comment = 'hb:' + hashlib.sha256(str(child['client_order_id']).encode()).hexdigest()[:24]
            tick=float(spec['tick_size'])
            if not math.isfinite(tick) or tick<=0:
                raise RuntimeError('NATIVE_TICK_SIZE_REQUIRED')
            buy=child['side'].lower()=='buy'
            stop=(math.ceil(float(child['sl'])/tick-1e-9) if buy else math.floor(float(child['sl'])/tick+1e-9))*tick
            target=(math.floor(float(child['tp'])/tick+1e-9) if buy else math.ceil(float(child['tp'])/tick-1e-9))*tick
            if ai and (abs(stop-float(child['sl']))>1e-8 or abs(target-float(child['tp']))>1e-8):
                raise RuntimeError('MT5_AI_LEVELS_NOT_PROVIDER_EXACT')
            legs.append({**child, 'sl':round(stop,spec['digits']), 'tp':round(target,spec['digits']), 'symbol':spec['broker_symbol'], 'comment':comment, 'state':'NEW'})
        key = hashlib.sha256(str(payload['phase_d_intent_id']).encode()).hexdigest()
        path = self.directory / (key + '.json')
        if path.exists():
            record = json.loads(path.read_text())
            if record['payload'] != payload:
                raise RuntimeError('MANAGED_PLAN_CONTENT_CHANGED')
            return record['result']  # No re-submission after restart or an uncertain request.
        current = self.client.get_positions()
        if ai and any(p.get('symbol') in {leg['symbol'] for leg in legs} for p in current):
            raise RuntimeError('MT5_AI_SYMBOL_ALREADY_EXPOSED')
        if ai:
            assert_ai_entry_capacity(payload, current, self.client.get_orders(), now=time.time())
        history = self.client.get_history()
        if not isinstance(history,list):
            raise RuntimeError('NATIVE_PLAN_HISTORY_UNAVAILABLE')
        if any(p.get('comment') in {l['comment'] for l in legs} for p in current + history):
            raise RuntimeError('NATIVE_PLAN_EXISTS_JOURNAL_RECONCILIATION_REQUIRED')
        if ai:
            assert_ai_capacity_fresh(payload.get('ai_capacity'), time.time())
        record = {'submitted_at':time.time(),'command_id':command_id,'payload':payload,'legs':legs,'result':{'success':True,'lifecycle_event':'SUBMISSION_UNCERTAIN'},'completed':False}
        self._save(path, record)
        for leg in legs:
            leg['state'] = 'SUBMITTING'
            self._save(path, record)
            if ai:
                try:
                    assert_ai_capacity_fresh(payload.get('ai_capacity'), time.time())
                except RuntimeError as error:
                    # This child has not crossed the native send boundary. Keep
                    # prior fills protected; the existing partial-entry manager
                    # reconciles/closes them without ever submitting this leg.
                    leg['state'] = 'NEW'
                    partial = any(l.get('position_id') for l in legs)
                    record['result'] = {'success':partial,'lifecycle_event':'PARTIAL_FILL' if partial else 'ENTRY_REJECTED','children':legs,'error_code':str(error)}
                    self._save(path,record)
                    return record['result']
            result = self.client.place_order({**leg,'volume':leg['quantity'],**({'ai_managed':True} if ai else {}),'authorized_risk_amount':(float(payload['authorized_risk_amount'])*float(leg['quantity'])/float(payload['quantity'])) if payload.get('authorized_risk_amount') is not None else None}, **({'managed_stop_only': True} if runner else {}))
            leg['receipt'] = result
            if not result.get('success'):
                leg['state'] = 'UNCERTAIN_OR_REJECTED'
                record['result'] = {'success':True,'lifecycle_event':'PARTIAL_FILL' if any(l.get('position_id') for l in legs) else 'SUBMISSION_UNCERTAIN','children':legs,'error_code':'CHILD_SUBMISSION_REQUIRES_RECONCILIATION'}
                self._save(path, record)
                return record['result']
            position = self._position(leg, self.client.get_positions())
            if not position or float(position['quantity']) > float(leg['quantity']) + 1e-9:
                leg['state'] = 'RECONCILIATION_REQUIRED'
                record['result'] = {'success':True,'lifecycle_event':'SUBMISSION_UNCERTAIN','children':legs}
                self._save(path, record)
                return record['result']
            leg['position_id'], leg['entry_price'], leg['filled_quantity'] = str(position['ticket']),float(position['entry_price']),float(position['quantity'])
            if not position.get('sl') or (not runner and not position.get('tp')) or (float(position['sl'])+1e-8<float(leg['sl']) if leg['side'].lower()=='buy' else float(position['sl'])-1e-8>float(leg['sl'])) or abs(float(position['tp'])-float(leg['tp'])) > 1e-8:
                leg['state'] = 'PROTECTION_INCIDENT'
                record['result'] = {'success':True,'lifecycle_event':'PROTECTION_MISSING','children':legs}
                self._save(path, record)
                return record['result']
            opened = float(position.get('time') or (0 if ai else record['submitted_at']))
            if not math.isfinite(opened) or opened <= 0 or opened > time.time()+5:
                raise RuntimeError('MANAGED_POSITION_OPEN_TIME_INVALID')
            leg['opened_at'] = opened
            if ai:
                leg['position_identifier'] = str(position.get('identifier', position['ticket']))
            leg['state'] = 'PROTECTED'
            self._save(path, record)
            if abs(leg['filled_quantity']-float(leg['quantity'])) > 1e-9:
                record['result'] = {'success':True,'lifecycle_event':'PARTIAL_FILL','children':legs}
                self._save(path, record)
                return record['result']
        record['result'] = {'success':True,'lifecycle_event':'PROTECTION_CONFIRMED','children':legs,'provider_position_ids':[l['position_id'] for l in legs]}
        self._save(path, record)
        return record['result']

    def _trail(self, path, record, leg, position, market_cache):
        validate_policy(record['payload']['trailing_policy'])
        # monitor validates the same account/terminal scope before management.
        side = 1 if leg['side'].lower() == 'buy' else -1
        entry = float(leg.get('entry_price') or position['entry_price'])
        initial_distance = side * (entry-float(leg['sl']))
        current = float(position.get('sl') or 0)
        price = float(position.get('current_price') or 0)
        if not initial_distance > 0 or not current > 0 or not price > 0 or not math.isfinite(price):
            return
        state = leg.setdefault('trailing', {'initial_distance':initial_distance,'best_favorable':0})
        if abs(state['initial_distance']-initial_distance) > 1e-8:
            raise RuntimeError('TRAILING_INITIAL_RISK_CHANGED')
        state['best_favorable'] = max(state['best_favorable'], side*(price-entry))
        self._save(path, record)  # Survives cloud outages and restarts before modification.
        symbol = leg['symbol']
        if symbol not in market_cache:
            market_cache[symbol] = self.client.get_market_data(record['payload']['symbol'], symbol, ['15m'], bars=32)
        atr = closed_atr(market_cache[symbol], time.time())
        if atr is None or time.time()-state.get('last_attempt_at',0) < 1:
            return
        spec = self.client.get_symbol_info(record['payload']['symbol'])
        target = next_stop(side,entry,initial_distance,state['best_favorable'],current,atr,float(spec['tick_size']))
        if side*(target-current) <= .5*float(spec['tick_size']):
            return
        state.update(last_attempt_at=time.time(),requested_stop=target,atr=atr)
        self._save(path,record)
        # A gap through the requested stop closes the exact owned ticket; never
        # place an invalid stop behind the quote or move protection backwards.
        if side*(price-target) <= 0:
            self.client.close_position(str(position['ticket']),volume=None)
            state['state'] = 'TRAIL_CLOSE_PENDING'
        else:
            result = self.client.modify_position(str(position['ticket']),sl=target,tp=leg['tp'])
            observed = self._position(leg,self.client.get_positions())
            state['state'] = 'OBSERVED' if result.get('success') and observed and side*(float(observed.get('sl') or 0)-target) >= -1e-8 else 'RETRY_REQUIRED'
        self._save(path,record)

    def _cell47_runner(self, path, record, leg, position, market_cache):
        side = 1 if leg['side'].lower() == 'buy' else -1
        entry, original_stop = float(leg['entry_price']), float(leg['sl'])
        price, stop = float(position['current_price']), float(position['sl'])
        distance = side * (entry - original_stop)
        if distance <= 0 or price <= 0:
            raise RuntimeError('CELL47_RUNNER_FILL_INVALID')
        state = leg.setdefault('cell47', {})
        state['best'] = max(state.get('best',0), side * (price-entry))
        ticket = str(position['ticket'])
        if 'partial_requested' not in state and side * (price-entry) >= 1.5*distance:
            state['partial_requested'] = time.time()
            self._save(path,record)  # Never repeat an uncertain venue request.
            state['partial_receipt'] = self.client.close_position(ticket,volume=leg['filled_quantity']/2)
            self._save(path,record)
        if 'partial_requested' not in state:
            return
        if not state.get('partial_confirmed'):
            observed = self._position(leg,self.client.get_positions())
            exits = self.client.position_deals(ticket)
            closed = sum(float(d['volume']) for d in exits if d.get('is_exit') and str(d.get('position_id'))==ticket)
            if not observed or abs(float(observed['quantity'])-leg['filled_quantity']/2)>1e-9 or abs(closed-leg['filled_quantity']/2)>1e-9:
                return
            state['partial_confirmed'] = True
            record['result'] = {'success':True,'lifecycle_event':'TP1_FILLED','children':record['legs']}
            self._save(path,record)
            return  # Report the observed partial before a later breakeven event.
        if not state.get('breakeven_confirmed'):
            if side*(stop-entry)<0:
                self.client.modify_position(ticket,sl=entry,tp=0)
                observed = self._position(leg,self.client.get_positions())
                if not observed or side*(float(observed.get('sl') or 0)-entry)<0:
                    return
                stop=float(observed['sl'])
            state['breakeven_confirmed']=True
            record['result'] = {'success':True,'lifecycle_event':'BREAKEVEN_CONFIRMED','children':record['legs']}
            self._save(path,record)
        symbol=leg['symbol']
        if symbol not in market_cache:
            market_cache[symbol]=self.client.get_market_data(record['payload']['cell47_runner']['symbol'],symbol,['4h'],bars=120)
        closed=closed_runner_bars(market_cache[symbol],time.time())
        if closed is None:
            return
        boundary, atr = closed
        opened=float(leg['opened_at'])
        if boundary<=opened or boundary<=state.get('trail_boundary',0):
            return
        spec=self.client.get_symbol_info(record['payload']['symbol'])
        target=next_runner_stop(side,entry,state['best'],stop,atr,float(spec['tick_size']))
        if side*(target-stop)>0:
            if side*(price-target)<=0:
                self.client.close_position(ticket)
                return
            result=self.client.modify_position(ticket,sl=target,tp=0)
            if not result.get('success'):
                return
        state['trail_boundary']=boundary

    def monitor(self):
        self._scope()
        if not self.directory.exists():
            return
        positions = self.client.get_positions()
        market_cache = {}
        for path in self.directory.glob('*.json'):
            record = json.loads(path.read_text())
            if 'ai_management' in record['payload']:
                digest = hashlib.sha256(json.dumps(record['result'], sort_keys=True, allow_nan=False).encode()).hexdigest()
                if record.get('completed') and record.get('reported_ai_receipt') == digest:
                    continue
                try:
                    monitor_ai_positions(self, path, record)
                except (RuntimeError, ValueError, KeyError, TypeError) as error:
                    # An incomplete receipt for one plan must not disable the
                    # native protection of other positions or fall into legacy
                    # trailing. Preserve its journal and report reconciliation.
                    record['ai_reconciliation_error']={'code':str(error)[:200],'observed_at':time.time()}
                    record['result']={'success':True,'lifecycle_event':'RECONCILIATION_STARTED','children':record['legs'],
                                      'error_code':str(error)[:200],'management':record.get('management')}
                    self._save(path,record)
                    digest=hashlib.sha256(json.dumps(record['result'],sort_keys=True,allow_nan=False).encode()).hexdigest()
                    if record.get('reported_ai_receipt') != digest and self.cloud.ack_command(record['command_id'],True,result_data=record['result']):
                        record['reported_ai_receipt']=digest
                        self._save(path,record)
                continue
            if record.get('completed') and record.get('reported_lifecycle') == record['result'].get('lifecycle_event'):
                continue
            legs = record['legs']
            runner = validate_runner(record['payload'])
            for leg in legs:
                position = self._position(leg, positions)
                if not position:
                    continue
                leg['position_id'] = str(position['ticket'])
                holding = record['payload'].get('maximum_holding_seconds')
                if holding is not None:
                    opened = float(leg.get('opened_at') or position.get('time') or record.get('submitted_at') or 0)
                    if not math.isfinite(opened) or opened <= 0:
                        raise RuntimeError('MANAGED_POSITION_OPEN_TIME_REQUIRED')
                    deadline = opened + float(holding)
                    if time.time() >= deadline and time.time()-float(leg.get('timeout_close_attempt_at',0)) >= 5:
                        leg['timeout_close_attempt_at'] = time.time()
                        record['management'] = {'reason':'MAXIMUM_HOLD','deadline_at':deadline,'state':'CLOSE_PENDING'}
                        self._save(path,record)
                        self.client.close_position(str(position['ticket']),volume=None)
                if record['payload'].get('trailing_policy') is not None and not record.get('management'):
                    try:
                        self._trail(path, record, leg, position, market_cache)
                    except Exception as error:
                        leg.setdefault('trailing', {})['read_error'] = type(error).__name__
                        self._save(path, record)
                # Repair absent protection without loosening a better existing stop.
                current_stop = float(position.get('sl') or 0)
                buy = leg['side'].lower() == 'buy'
                target = float(leg['sl'])
                safe_stop = max(current_stop,target) if buy else min(current_stop,target) if current_stop else target
                if not current_stop or (not runner and not position.get('tp')):
                    leg.setdefault('protection_incident_at',time.time())
                    self.client.modify_position(str(position['ticket']), sl=safe_stop, tp=leg['tp'])
                    if time.time()-leg['protection_incident_at']>30:
                        self.client.close_position(str(position['ticket']),volume=None)
                    record['result']={'success':True,'lifecycle_event':'PROTECTION_MISSING','children':legs}
                elif runner:
                    try:
                        self._cell47_runner(path, record, leg, position, market_cache)
                    except (RuntimeError, ValueError, KeyError) as error:
                        leg.setdefault('cell47', {})['read_error'] = type(error).__name__
            if len(legs) == 1:
                leg = legs[0]
                if leg.get('position_id') and not self._position(leg, positions):
                    deals = self.client.position_deals(leg['position_id'])
                    scoped = [d for d in deals if str(d.get('position_id')) == leg['position_id']]
                    volume = float(leg.get('filled_quantity', leg['quantity']))
                    exited = sum(float(d['volume']) for d in scoped if d.get('is_exit'))
                    if exited + 1e-9 >= volume:
                        target = sum(float(d['volume']) for d in scoped if d.get('is_tp_exit'))
                        record['result'] = {'success':True,'lifecycle_event':'TP2_FILLED' if target + 1e-9 >= volume else 'POSITION_CLOSED','children':legs}
                        record['completed'] = True
            else:
                first, runner = legs
                first_open = self._position(first, positions)
                runner_open = self._position(runner, positions)
                if not first_open and first.get('position_id'):
                    deals = self.client.position_deals(first['position_id'])
                    closed = sum(float(d['volume']) for d in deals if d.get('is_tp_exit') and str(d['position_id']) == first['position_id'])
                    if closed + 1e-9 >= float(first.get('filled_quantity', first['quantity'])):
                        record['result']={'success':True,'lifecycle_event':'TP1_FILLED','children':legs}
                        if runner_open:
                            entry = float(runner_open['entry_price'])
                            stop = float(runner_open.get('sl') or 0)
                            better = stop >= entry if runner['side'].lower() == 'buy' else 0 < stop <= entry
                            if not better:
                                self.client.modify_position(str(runner_open['ticket']), sl=entry, tp=float(runner['tp']))
                            observed = self._position(runner,self.client.get_positions())
                            if observed and (float(observed.get('sl') or 0) >= entry if runner['side'].lower() == 'buy' else 0 < float(observed.get('sl') or 0) <= entry):
                                record['result']={'success':True,'lifecycle_event':'BREAKEVEN_CONFIRMED','children':legs}
                if not first_open and not runner_open and all(l.get('position_id') for l in legs):
                    closed_all = True
                    runner_tp = False
                    for leg in legs:
                        deals = self.client.position_deals(leg['position_id'])
                        exited = sum(float(d['volume']) for d in deals if d.get('is_exit') and str(d['position_id']) == leg['position_id'])
                        closed_all = closed_all and exited + 1e-9 >= float(leg.get('filled_quantity',leg['quantity']))
                        if leg is runner:
                            runner_tp = sum(float(d['volume']) for d in deals if d.get('is_tp_exit') and str(d['position_id']) == leg['position_id']) + 1e-9 >= float(leg.get('filled_quantity',leg['quantity']))
                    if closed_all:
                        record['result']={'success':True,'lifecycle_event':'TP2_FILLED' if runner_tp else 'POSITION_CLOSED','children':legs}
                        record['completed']=True
            if record.get('management'):
                if record.get('completed'):
                    record['management']['state'] = 'CLOSED'
                record['result']['management'] = record['management']
            record['result']['provider_position_ids']=[l['position_id'] for l in legs if l.get('position_id')]
            self._save(path, record)
            event=record['result'].get('lifecycle_event')
            if record.get('reported_lifecycle') != event and self.cloud.ack_command(record['command_id'],True,result_data=record['result']):
                record['reported_lifecycle']=event
                self._save(path,record)
