"""Persistent closed-bar E/G paper execution worker.

Run with a normalized market snapshot and optional Telegram webhook updates.
This worker uses modeled equity only, so disabling dry-run requires a separate,
authoritative venue account integration.
"""
import argparse
from collections import Counter, defaultdict
from contextlib import contextmanager
import fcntl
import hmac
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from math import isfinite
import os
from pathlib import Path
import tempfile
from urllib.request import Request, urlopen

from crypto_prop_all_weather import E, G, RANGE, AllWeatherAccount, generate as historical_generate
from crypto_prop_native_policy import NativeTargetAccount, generate
from crypto_prop_idea import Q, Cycle, month
from crypto_prop_iteration3 import prepare_universe

DRY_RUN = True
PHASES = {'PHASE_1': 'PHASE_1', 'PHASE_2': 'PHASE_2', 'FUNDED_MONTHLY': 'FUNDED'}


class PaperBracket:
    """The paper ledger installs the bracket and fill in one state commit."""
    def after_entry(self, signal, at, marks):
        super().after_entry(signal, at, marks)
        symbol = signal['symbol']
        position = self.positions[symbol]
        entry, stop, target, side = (position[k] for k in ('entry', 'stop', 'target', 'side'))
        if not (entry > 0 and 0 < stop and side*(entry-stop) > 0):
            raise ValueError('invalid paper stop')
        uncapped = signal['strategy_id'] == G and isinstance(self, HistoricalPaperAccount)
        if not uncapped and not (isfinite(target) and target > 0 and side*(target-entry) > 0):
            raise ValueError('invalid paper target')
        position['protection'] = 'TRAIL_AND_STOP' if uncapped else 'STOP_AND_TARGET'


class PaperBracketAccount(PaperBracket, NativeTargetAccount):
    pass


class HistoricalPaperAccount(PaperBracket, AllWeatherAccount):
    pass


def checkpoint(account):
    result = {}
    for name, value in vars(account).items():
        if name in {'specs', 'trailing'}:
            continue
        if isinstance(value, set):
            value = sorted(value)
        elif isinstance(value, Cycle):
            value = vars(value)
        elif name == 'positions':
            value = {symbol: dict(p, target=p['target'] if isfinite(p['target']) else None)
                     for symbol, p in value.items()}
        result[name] = value
    return result


def restore(account, saved):
    expected = set(vars(account)) - {'specs', 'trailing'}
    if set(saved) != expected:
        raise ValueError('incompatible account checkpoint')
    for name, value in saved.items():
        if isinstance(getattr(account, name), set):
            value = {tuple(item) if isinstance(item, list) else item for item in value}
        elif name in {'events', 'blocked'}:
            value = Counter(value)
        elif name == 'cycle':
            value = Cycle(**value)
        elif name == 'harvest_attempts':
            value = {int(key): item for key, item in value.items()}
        elif name == 'positions':
            for position in value.values():
                if position['strategy_id'] == G and position['target'] is None:
                    position['target'] = float('inf')
        setattr(account, name, value)


@contextmanager
def exclusive(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.with_suffix('.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def save_atomic(path, state):
    fd, staging = tempfile.mkstemp(prefix='.prop-', dir=path.parent)
    try:
        with os.fdopen(fd, 'w') as file:
            json.dump(state, file, allow_nan=False, separators=(',', ':'))
            file.flush()
            os.fsync(file.fileno())
        os.replace(staging, path)
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(staging):
            os.unlink(staging)


def read_state(path):
    return json.loads(path.read_bytes()) if path.exists() else None


def timeline(data, symbols, after, cutoff, generate_offers=generate):
    opens, closes, funding, signals = (defaultdict(dict), defaultdict(dict),
                                      defaultdict(lambda: defaultdict(list)), defaultdict(list))
    trails = {}
    for symbol in symbols:
        for bar in data['frames'][symbol]['15m']:
            if bar['t'] >= data['start']:
                opens[bar['t']][symbol] = bar
                closes[bar['t']+Q][symbol] = bar
        for f in data['funding'][symbol]:
            funding[int(f['fundingTime'])][symbol].append(f)
        events, trails[symbol], _ = generate_offers(symbol, data)
        for s in events:
            signals[s['at']].append(s)
    ticks = sorted(t for t in set(opens)|set(closes)|set(funding) if after < t <= cutoff)
    return ticks, opens, closes, funding, signals, trails


def announce(state, kind, at, **fields):
    state['outbox'].append(dict(id=f'{state["account_id"]}:{state["alert_sequence"]}',
                                kind=kind, at=at, **fields))
    state['alert_sequence'] += 1


def advance(path, data, account_id, phase, cutoff, *, dry_run=DRY_RUN, historical=False, requested=None):
    if dry_run is not True:
        raise ValueError('live/demo submission requires an authoritative account and verified venue brackets')
    if not data['start'] <= cutoff < data['end']:
        raise ValueError('cutoff outside normalized snapshot')
    eligible = prepare_universe(data, tuple(data['frames']))
    symbols = eligible if requested is None else tuple(s for s in eligible if s in requested)
    if not symbols or (requested is not None and set(symbols) != set(requested)):
        raise ValueError('requested contracts lack complete paper data')
    identity = dict(schema=2, model='EGH_RESEARCH' if historical else 'EG_6R',
                    account_id=account_id, phase=phase, start=data['start'],
                    symbols=list(symbols), dry_run=True)
    with exclusive(path):
        state = read_state(path)
        if state is None:
            state = dict(**identity, watermark=data['start']-1, marks={}, outbox=[],
                         alert_sequence=0, reset_from_month=None, last_update_id=-1)
        elif any(state.get(k) != value for k, value in identity.items()):
            raise ValueError('state belongs to another account, phase or universe')
        if cutoff < state['watermark']:
            raise ValueError('cannot move state backward')
        ticks, opens, closes, funding, signals, trails = timeline(data, symbols, state['watermark'], cutoff, historical_generate if historical else generate)
        account_type = HistoricalPaperAccount if historical else PaperBracketAccount
        account = account_type(account_id, PHASES[phase], True, data, trails, (E, G, RANGE) if historical else (E, G))
        if 'account' in state:
            restore(account, state['account'])
            account.end = data['end']
        marks = dict(state['marks'])
        for at in ticks:
            prior = dict(marks)
            marks.update({s:b['c'] for s,b in closes[at].items()})
            marks.update({s:b['o'] for s,b in opens[at].items()})
            # Never trade on a partially received cross-asset execution snapshot.
            batch = sorted(signals[at], key=lambda s: (s['strategy_id'],s['symbol']))
            if batch and set(opens[at]) != set(symbols):
                raise ValueError('incomplete synchronized execution marks')
            old_sequence, decisions = account.sequence, len(account.decisions)
            old_lock, old_static = account.daily_lock, account.static_locked
            old_target = account.cycle.target_at
            old_harvest, old_floor = account.harvesting, len(account.floor_history)
            account.observe(at, closes[at], opens[at], batch, funding[at], marks, prior)
            for symbol, p in account.positions.items():
                if p['opened'] == at and account.sequence > old_sequence:
                    announce(state, 'OPEN', at, symbol=symbol, strategy=p['strategy_id'],
                             stop=p['stop'], take_profit=p['target'] if p['protection']=='STOP_AND_TARGET' else None,
                             protection=p['protection'])
            for decision in account.decisions[decisions:]:
                announce(state, 'CLOSE', at, symbol=decision['symbol'],
                         net=decision['net'], reason=decision['reason'])
            if account.daily_lock and not old_lock:
                announce(state, 'DAILY_LOCK', at)
            if account.static_locked and not old_static:
                announce(state, 'STATIC_LOCK', at)
            if account.harvesting and not old_harvest:
                announce(state, 'HARVEST_STARTED', at, active_days=account.target_entry_days)
            if account.cycle.target_at == at and account.cycle.target_at != old_target:
                announce(state, 'PAYOUT_LOCK' if account.phase == 'FUNDED' else 'CHALLENGE_LOCK',
                         at, booked_pct=account.cycle.booked_pct)
            for event in account.floor_history[old_floor:]:
                announce(state, event['action'], at, floor_pct=event['floor_pct'])
            if (state['reset_from_month'] is not None and month(at) > state['reset_from_month']
                    and not account.static_locked):
                announce(state, 'NEXT_MONTH_RESET', at, month=account.cycle.key,
                         awaiting_withdrawal_mark=getattr(account,'awaiting_withdrawal_mark',False))
                state['reset_from_month'] = None
        state.update(account=checkpoint(account), marks=marks, watermark=cutoff)
        save_atomic(path, state)
        return state


def telegram_update(path, update, *, expected_secret, presented_secret, owner_id, chat_id):
    if not expected_secret or not hmac.compare_digest(presented_secret, expected_secret):
        raise PermissionError('invalid Telegram webhook secret')
    message = update.get('message', {})
    if (message.get('from', {}).get('id') != owner_id or message.get('chat', {}).get('id') != chat_id
            or message.get('text') != '/unlock_next_month'):
        return False
    update_id = update.get('update_id')
    if type(update_id) is not int:
        return False
    with exclusive(path):
        state = read_state(path)
        if state is None or state['phase'] != 'FUNDED_MONTHLY':
            return False
        account = state['account']
        if (update_id <= state['last_update_id'] or account['static_locked'] or account['positions']
                or account['cycle']['target_at'] is None):
            return False
        state['last_update_id'] = update_id
        if state['reset_from_month'] is None:
            state['reset_from_month'] = account['cycle']['key']
            if state.get('model') == 'EG_6R':
                account['pending_payout_month'] = state['reset_from_month']
            announce(state, 'NEXT_MONTH_RESET_SCHEDULED', state['watermark'], month=state['reset_from_month'])
        save_atomic(path, state)
        return True


def relay_alerts(path, token, chat_id, *, transport=urlopen):
    """Explicitly opt in to forwarding paper events. Retries may duplicate an alert."""
    if not token or type(chat_id) is not int:
        raise ValueError('Telegram token and configured chat required')
    with exclusive(path):
        state = read_state(path)
        if not state:
            return
        while state['outbox']:
            event = state['outbox'][0]
            payload = json.dumps(dict(chat_id=chat_id, text='[Paper Crypto Prop] '+json.dumps(event))).encode()
            request = Request(f'https://api.telegram.org/bot{token}/sendMessage', data=payload,
                              headers={'Content-Type':'application/json'}, method='POST')
            with transport(request, timeout=10) as response:
                if not json.load(response).get('ok'):
                    raise RuntimeError('Telegram declined alert')
            state['outbox'].pop(0)
            save_atomic(path, state)


def schedule_paper_reset(path):
    with exclusive(path):
        state = read_state(path)
        if not state or state['model'] != 'EG_6R' or state['phase'] != 'FUNDED_MONTHLY':
            raise ValueError('requires an E/G Funded paper account')
        account = state['account']
        if account['static_locked'] or account['positions'] or account['cycle']['target_at'] is None:
            raise ValueError('requires a flat payout lock')
        if state['reset_from_month'] is None:
            state['reset_from_month'] = account['cycle']['key']
            account['pending_payout_month'] = state['reset_from_month']
            announce(state, 'NEXT_MONTH_RESET_SCHEDULED', state['watermark'], month=state['reset_from_month'])
            save_atomic(path, state)


def lock_paper(path, data):
    with exclusive(path):
        state = read_state(path)
        if not state:
            return
        if state['model'] != 'EG_6R':
            raise ValueError('requires an active E/G paper account')
        account = PaperBracketAccount(state['account_id'], PHASES[state['phase']], True, data, {}, (E,G))
        restore(account, state['account'])
        at = state['watermark']
        prior = len(account.decisions)
        account.flatten(state['marks'], at, 'PAPER_EMERGENCY_LOCK')
        for decision in account.decisions[prior:]:
            announce(state, 'CLOSE', at, symbol=decision['symbol'], net=decision['net'], reason=decision['reason'])
        account.static_locked = True
        state['account'] = checkpoint(account)
        save_atomic(path, state)


def serve_telegram(path, *, port, expected_secret, owner_id, chat_id):
    """Receive Telegram webhook updates through a local TLS-terminating proxy."""
    if not expected_secret:
        raise ValueError('TELEGRAM_WEBHOOK_SECRET is required')

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path != '/telegram/crypto-prop':
                self.send_error(404)
                return
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= 65536:
                    self.send_error(413)
                    return
                update = json.loads(self.rfile.read(length))
                accepted = telegram_update(
                    path, update, expected_secret=expected_secret,
                    presented_secret=self.headers.get('X-Telegram-Bot-Api-Secret-Token', ''),
                    owner_id=owner_id, chat_id=chat_id)
            except PermissionError:
                self.send_error(403)
                return
            except (ValueError, AttributeError):
                self.send_error(400)
                return
            body = json.dumps(dict(accepted=accepted)).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with HTTPServer(('127.0.0.1', port), Handler) as server:
        server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state', type=Path, default=Path('.tmp/crypto-prop/bot_state.json'))
    actions = parser.add_subparsers(dest='action', required=True)
    execute = actions.add_parser('advance')
    execute.add_argument('snapshot', type=Path)
    execute.add_argument('--account', required=True)
    execute.add_argument('--phase', choices=PHASES, required=True)
    execute.add_argument('--as-of-ms', type=int, required=True)
    execute.add_argument('--symbols')
    paper_lock = actions.add_parser('lock-paper')
    paper_lock.add_argument('snapshot', type=Path)
    actions.add_parser('schedule-paper-reset')
    webhook = actions.add_parser('telegram-update')
    webhook.add_argument('json_update', type=Path)
    webhook.add_argument('--owner-id', type=int, required=True)
    webhook.add_argument('--chat-id', type=int, required=True)
    server = actions.add_parser('serve-telegram')
    server.add_argument('--port', type=int, default=8712)
    server.add_argument('--owner-id', type=int, required=True)
    server.add_argument('--chat-id', type=int, required=True)
    relay = actions.add_parser('relay-alerts')
    relay.add_argument('--chat-id', type=int, required=True)
    args = parser.parse_args()
    if args.action == 'advance':
        state = advance(args.state, json.loads(args.snapshot.read_bytes()), args.account, args.phase,
                        args.as_of_ms, dry_run=os.environ.get('DRY_RUN','true').lower() == 'true',
                        requested=args.symbols.split(',') if args.symbols else None)
        print(json.dumps(dict(dry_run=state['dry_run'], watermark=state['watermark'],
                              balance=state['account']['balance'], alerts=len(state['outbox']))))
    elif args.action == 'lock-paper':
        lock_paper(args.state, json.loads(args.snapshot.read_bytes()))
    elif args.action == 'schedule-paper-reset':
        schedule_paper_reset(args.state)
    elif args.action == 'telegram-update':
        print(json.dumps(dict(accepted=telegram_update(
            args.state, json.loads(args.json_update.read_bytes()),
            expected_secret=os.environ.get('TELEGRAM_WEBHOOK_SECRET',''),
            presented_secret=os.environ.get('TELEGRAM_REQUEST_SECRET',''),
            owner_id=args.owner_id, chat_id=args.chat_id))))
    elif args.action == 'serve-telegram':
        serve_telegram(args.state, port=args.port, expected_secret=os.environ.get('TELEGRAM_WEBHOOK_SECRET',''),
                       owner_id=args.owner_id, chat_id=args.chat_id)
    else:
        relay_alerts(args.state, os.environ.get('TELEGRAM_BOT_TOKEN',''), args.chat_id)


if __name__ == '__main__':
    main()
