"""Run the frozen one-slot Crypto doubling comparison. No production changes."""
from collections import defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path
from statistics import median
import subprocess

from crypto_prop_idea import D
from personal_crypto_30pct import SizedAccount
from personal_crypto_doubling_data import CACHE, WINDOWS
from personal_crypto_two_slots import H, Q, PRIMARY, ROOT, SYMBOLS, WIDTH, load, month, setup, source_offers, summarize

OUT = ROOT / 'docs/research/personal-crypto-doubling-20261207'
SLEEVE = 'research.crypto-taker-pressure-reversal-15m'
CASES = {'PULLBACK_2': (2, False), 'PULLBACK_3': (3, False), 'REVERSAL': (.5, True),
         'COMBINED_2': (2, True), 'COMBINED_3': (3, True)}


def taker_share(bar, side):
    share = bar['tq'] / bar['qv'] if bar['qv'] else .5
    return share if side == 1 else 1 - share


def reversal(symbol, history, shock, confirm, now):
    to_boundary = WIDTH - now % WIDTH
    if not now % WIDTH or to_boundary < H:
        return None
    body = shock['c'] / shock['o'] - 1
    if abs(body) < .004:
        return None
    turnover = median(b['qv'] for b in history)
    if turnover <= 0 or shock['qv'] < 1.5 * turnover:
        return None
    side = -1 if body > 0 else 1
    if taker_share(shock, -side) < .60 or taker_share(confirm, side) < .53:
        return None
    price = confirm['c']
    if side * (price - (shock['o'] + shock['c']) / 2) <= 0 or side * (price - confirm['o']) <= 0:
        return None
    extreme = min(shock['l'], confirm['l']) if side == 1 else max(shock['h'], confirm['h'])
    stop = extreme - side * .001 * price
    risk = side * (price - stop)
    if not .004 <= risk / price <= .013:
        return None
    return setup(symbol, SLEEVE, now, side, price, stop, price + side * 1.8 * risk,
                 min(2 * H, to_boundary) / H) | {'turnover_ratio': shock['qv'] / turnover}


def reversal_signals(data):
    for symbol in SYMBOLS:
        rows = data['frames'][symbol]['15m']
        for i in range(33, len(rows)):
            now = rows[i]['t'] + Q
            if not data['start'] <= now < data['end'] or rows[i]['t'] - rows[i - 33]['t'] != 33 * Q:
                continue
            signal = reversal(symbol, rows[i - 33:i - 1], rows[i - 1], rows[i], now)
            if signal:
                yield signal


def generate_primary(data):
    source = {'start': data['start'], 'end': data['end'],
              'frames': {s: {'4h': f['4h']} for s, f in data['frames'].items()}}
    result = subprocess.run(['node', '--import', 'tsx', 'scripts/research/mission1/personal-crypto-doubling-primary.ts'],
                            input=json.dumps(source).encode(), check=True, cwd=ROOT, stdout=subprocess.PIPE)
    return json.loads(result.stdout)


class SleeveAccount(SizedAccount):
    def __init__(self, name, bps, data):
        risk, _ = CASES[name]
        super().__init__(risk, 0, bps / 10_000, data)
        self.name = name
        self.ids.add(SLEEVE)
        self.reversal_entries = defaultdict(int)

    def admit(self, at, opens, signal, marks):
        if signal['strategy_id'] == PRIMARY:
            return super().admit(at, opens, signal, marks)
        if self.positions or signal['symbol'] not in opens or self.reversal_entries[at // D] >= 2:
            return
        opening = opens[signal['symbol']]['o']
        if abs(opening / signal['reference'] - 1) > .0015:
            self.blocked['REVERSAL_ENTRY_GAP'] += 1
            return
        side = signal['side']
        fee, slip = self.entry_costs(signal)
        entry = self.entry_price(signal, opening, slip)
        exit_price = signal['target'] * (1 - side * slip)
        if (side * (exit_price - entry) - fee * (entry + exit_price)) / entry < .0025:
            self.blocked['REVERSAL_NET_TARGET'] += 1
            return
        self.risk = .5
        before = self.sequence
        self.step(at, {}, opens, [signal], {}, marks)
        if self.sequence > before:
            self.reversal_entries[at // D] += 1


def replay(data, swings):
    start, end = data['start'], data['end']
    reversals = list(reversal_signals(data))
    swing_at, sleeve_at = defaultdict(list), defaultdict(list)
    for offer in swings:
        swing_at[offer['at']].append(offer)
    for offer in reversals:
        sleeve_at[offer['at']].append(offer)
    opens, closes, funding = defaultdict(dict), defaultdict(dict), defaultdict(lambda: defaultdict(list))
    for symbol in SYMBOLS:
        for bar in data['frames'][symbol]['15m']:
            if start <= bar['t'] < end:
                opens[bar['t']][symbol] = bar
                closes[bar['t'] + Q][symbol] = bar
        for rate in data['funding'][symbol]:
            if start <= int(rate['fundingTime']) < end:
                funding[int(rate['fundingTime'])][symbol].append(rate)
    accounts = {(name, bps): SleeveAccount(name, bps, data) for name in CASES for bps in (10, 20)}
    marks, months, marks_at_day, doubles = {}, defaultdict(dict), defaultdict(dict), {}
    current = month(start)
    for at in sorted(set(opens) | set(closes) | set(funding)):
        marks.update({s: b['c'] for s, b in closes[at].items()})
        if not marks:
            marks.update({s: b['o'] for s, b in opens[at].items()})
        upcoming = month(at)
        for key, account in accounts.items():
            account.step(at, closes[at], {}, [], funding[at], marks)
            equity = account.equity(marks)
            if upcoming != current:
                months[key][current] = equity
            if at in (start + 60 * D, start + 90 * D):
                marks_at_day[key][(at - start) // D] = 100 * (equity / account.initial - 1)
            if at <= start + 90 * D and equity >= 2 * account.initial:
                doubles.setdefault(key, at)
        current = upcoming
        if at == end:
            break
        marks.update({s: b['o'] for s, b in opens[at].items()})
        for (name, _), account in accounts.items():
            if name != 'REVERSAL':
                for signal in sorted(swing_at.get(at, ()), key=lambda s: s['symbol']):
                    account.admit(at, opens[at], signal, marks)
            if CASES[name][1]:
                for signal in sorted(sleeve_at.get(at, ()), key=lambda s: (-s['turnover_ratio'], s['symbol'])):
                    account.admit(at, opens[at], signal, marks)

    results, ledger = {}, {}
    for key, account in accounts.items():
        case = summarize(account, marks, months[key])
        ledger[key] = case.pop('trades')
        results[key] = case
    for (name, cost), case in results.items():
        trades = ledger[name, cost]
        control = 'PULLBACK_3' if name.endswith('_3') else 'PULLBACK_2'
        active_days = {t['opened'] // D for t in trades}
        control_trades = ledger[control, cost]
        control_days = {t['opened'] // D for t in control_trades}
        swing_keys = {(t['symbol'], t['opened']) for t in trades if t['strategy_id'] == PRIMARY}
        displaced = sum((t['symbol'], t['opened']) not in swing_keys for t in control_trades)
        sleeve = [t for t in trades if t['strategy_id'] == SLEEVE]
        quiet = [t for t in sleeve if t['opened'] // D not in control_days]
        case.update(day_60_pct=marks_at_day[name, cost][60], day_90_pct=marks_at_day[name, cost][90],
                    first_double=doubles.get((name, cost)), peak_lock=accounts[name, cost].total_lock,
                    active_days=len(active_days), sleeve_entries=len(sleeve),
                    sleeve_net_cash=sum(t['net'] for t in sleeve),
                    quiet_sleeve_days=len({t['opened'] // D for t in quiet}),
                    quiet_sleeve_net_cash=sum(t['net'] for t in quiet),
                    displaced_control_swings=displaced if name.startswith('COMBINED') else None)
    return {'start': start, 'end': end, 'raw_swing': len(swings), 'raw_reversal': len(reversals),
            'cases': {f'{name}:{cost}': case for (name, cost), case in results.items()}}, {
        f'{name}:{cost}': trades for (name, cost), trades in ledger.items()
    }


def main():
    data, saved, digest = load('HISTORY')
    legacy = [s for s in saved if s['strategy_id'] == PRIMARY]
    regenerated = generate_primary(data)
    geometry = lambda signals: sorted((s['symbol'], s['at'], s['side'], s['reference'], s['stop'], s['target'],
                                       s['maximum_hold_ms']) for s in signals)
    if geometry(legacy) != geometry(regenerated):
        raise ValueError('Transfer evaluator differs from the saved development primary')
    scopes, ledgers = {}, {}
    baseline = json.loads((OUT.parent / 'personal-crypto-30pct-20261207/receipt.json').read_bytes())
    for name in ('DEVELOPMENT', *WINDOWS):
        if name == 'DEVELOPMENT':
            raw_signals, manifests = saved, []
        else:
            raw = (CACHE / f'{name}.json').read_bytes()
            data, digest = json.loads(raw), sha256(raw).hexdigest()
            raw_signals = generate_primary(data)
            manifests = json.loads((CACHE / f'{name}-sources.json').read_bytes())
        swings = [s for s in source_offers(data, raw_signals)['selected']['swings'] if s['strategy_id'] == PRIMARY]
        scope, ledgers[name] = replay(data, swings)
        scopes[name] = scope | {'input_sha256': digest, 'archives': manifests}
        if name == 'DEVELOPMENT':
            for risk in (2, 3):
                for bps in (10, 20):
                    a = scope['cases'][f'PULLBACK_{risk}:{bps}']
                    b = baseline['scopes']['HISTORY']['cases'][f'{risk}:0:{bps}']
                    assert a['net_pct'] == b['net_pct'] and a['day_90_pct'] == b['ninety_day_return_pct']
    packed = gzip.compress(json.dumps(ledgers, separators=(',', ':')).encode(), mtime=0)
    (OUT / 'trades.json.gz').write_bytes(packed)
    (OUT / 'receipt.json').write_text(json.dumps({
        'protocol_sha256': sha256((OUT / 'PROTOCOL.md').read_bytes()).hexdigest(),
        'script_sha256': sha256(Path(__file__).read_bytes()).hexdigest(),
        'trades_sha256': sha256(packed).hexdigest(), 'scopes': scopes,
    }, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
