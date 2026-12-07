"""Costed exit comparisons and conservative favorable excursion counts."""
from collections import defaultdict
import gzip
from hashlib import sha256
import json
import math
from pathlib import Path

from personal_crypto_two_slots import (
    ConcurrentAccount, PRIMARY, ROOT, SYMBOLS, Q, load, month, source_offers, summarize,
)

OUT = ROOT / 'docs/research/personal-crypto-exits-20261207'
EXITS = ('STATIC', 'TP1', 'TP2', 'TP3', 'TP4', 'BE1', 'BE2', 'STEP', 'TRAIL', 'SPLIT2')


def mark_excursion(position, bar, liquidation):
    side = position['side']
    entry = position['entry']
    opening = side * (bar['o'] - entry)
    extreme = side * ((bar['h'] if side == 1 else bar['l']) - entry)
    stopped = side * (bar['o'] - liquidation) <= 0 or (
        bar['l'] <= position['stop'] if side == 1 else bar['h'] >= position['stop'])
    target_distance = side * (position['target'] - entry)
    observed = opening if stopped else max(opening, min(extreme, target_distance))
    return max(position.get('favorable_seen', 0), observed)


def net_stop(position, wanted):
    """Invert the ledger's modeled exit slippage and allocated trade costs."""
    side, qty = position['side'], position['qty']
    incurred = (position['entry_fee_remaining'] + position['funding_remaining']) / qty
    fill = (side * position['entry'] + incurred + wanted) / (side - position['fee_rate'])
    return fill / (1 - side * position['slip'])


class ExitAccount(ConcurrentAccount):
    def __init__(self, arm, slots, slip, data):
        super().__init__(arm, slots, 2 if slots == 2 else 0, slip, data)
        self.excursions = {}

    def admit(self, at, opens, signal, marks):
        super().admit(at, opens, signal, marks)
        symbol = signal['symbol']
        position = self.positions.get(symbol)
        if not position or position['opened'] != at or 'unit_r' in position:
            return
        side = position['side']
        position['unit_r'] = side * (position['entry'] - position['initial_stop'])
        filters = {f['filterType']: f for f in self.specs[symbol]['filters']}
        position['tick'] = float(filters['PRICE_FILTER']['tickSize'])
        if self.name in ('TP1', 'TP2', 'TP3', 'TP4'):
            target = position['entry'] + side * int(self.name[-1]) * position['unit_r']
            position['target'] = self.round_price(position, target)
        if self.name == 'SPLIT2':
            position['tp1'] = self.round_price(position, position['entry'] + side * 2 * position['unit_r'])
            position['partial_fraction'] = .5

    @staticmethod
    def round_price(position, price):
        grid = position['tick']
        return (math.floor(price / grid) if position['side'] == 1 else math.ceil(price / grid)) * grid

    def process_bar(self, symbol, bar, at):
        position = self.positions[symbol]
        if position['opened'] > bar['t']:
            return
        position['favorable_seen'] = mark_excursion(position, bar, self.liquidation_price(position))
        super().process_bar(symbol, bar, at)
        if symbol not in self.positions:
            return
        self.ratchet(position, bar['c'])

    def ratchet(self, position, close):
        side, unit = position['side'], position['unit_r']
        close_r = side * (close - position['entry']) / unit
        best = max(close_r, position.get('best_close_r', 0))
        position['best_close_r'] = best
        minimum = None
        if self.name in ('BE1', 'BE2') and best >= int(self.name[-1]):
            minimum = net_stop(position, 0)
        if self.name == 'STEP':
            reached = next((level for level in (4, 3, 2) if best >= level), None)
            if reached is not None:
                minimum = net_stop(position, (reached - 1.5) * unit)
        if self.name == 'TRAIL' and best >= 2:
            trail = position['entry'] + side * (best - 1.5) * unit
            minimum = max((trail, net_stop(position, 0)), key=lambda px: side * px)
        if self.name == 'SPLIT2' and position['partial_taken']:
            minimum = net_stop(position, 0)
        if minimum is None:
            return
        desired = self.round_price(position, minimum)
        if side * (desired - position['stop']) > 0 and side * (close - desired) > 0:
            position['stop'] = desired

    def exit(self, symbol, reference, at, reason, quantity=None, liquidation=False):
        position = self.positions[symbol]
        # In the baseline a known favorable exit quote is itself an observed touch.
        side = position['side']
        position['favorable_seen'] = max(position.get('favorable_seen', 0),
                                         side * (reference - position['entry']))
        super().exit(symbol, reference, at, reason, quantity, liquidation)
        if symbol not in self.positions:
            exit_px = self.fills[-1]['exit']
            self.excursions[position['id']] = {
                'touch_r': position['favorable_seen'] / position['unit_r'],
                'exit_px_r': side * (exit_px - position['entry']) / position['unit_r'],
                'original_stop_exit': (position['stop'] == position['initial_stop']
                                       and 'STOP' in reason),
            }


def stats(a, final_result):
    trades = final_result['trades']
    final_result['win_rate_pct'] = 100 * sum(t['net'] > 0 for t in trades) / len(trades) if trades else None
    final_result['peak_lock'] = a.total_lock
    final_result['target_fills'] = sum(t['reason'] == 'TARGET' for t in trades)
    for t in trades:
        t.update(a.excursions[t['position_id']])
    if a.name != 'STATIC':
        return final_result
    final_result['ladder'] = {}
    for level in range(1, 6):
        touched = [t for t in trades if t['touch_r'] + 1e-9 >= level]
        final_result['ladder'][str(level)] = {
            'touched': len(touched),
            'exited_below_gross_r': sum(t['exit_px_r'] < level for t in touched),
            'exited_net_loss': sum(t['net'] < 0 for t in touched),
            'exited_initial_stop': sum(t['original_stop_exit'] for t in touched),
        }
    return final_result


def run_scope(scope):
    data, saved, digest = load(scope)
    start, end = data['start'], data['end']
    signals = defaultdict(list)
    for s in source_offers(data, saved)['selected']['swings']:
        if s['strategy_id'] == PRIMARY:
            signals[s['at']].append(s)
    cases = {(arm, slots, slip): ExitAccount(arm, slots, slip / 10_000, data)
             for arm in EXITS for slots in (1, 2) for slip in (10, 20)}
    opens, closes, funding = defaultdict(dict), defaultdict(dict), defaultdict(lambda: defaultdict(list))
    for symbol in SYMBOLS:
        for b in data['frames'][symbol]['15m']:
            if start <= b['t'] < end:
                opens[b['t']][symbol] = b
                closes[b['t'] + Q][symbol] = b
        for item in data['funding'][symbol]:
            funding[int(item['fundingTime'])][symbol].append(item)
    snapshots = defaultdict(dict)
    marks = {}
    current = month(start)
    for at in sorted(set(opens) | set(closes) | set(funding)):
        if not start <= at <= end:
            continue
        marks.update({s: b['c'] for s, b in closes[at].items()})
        upcoming = month(at)
        for key, a in cases.items():
            a.step(at, closes[at], {}, [], funding[at], marks)
            if upcoming != current:
                snapshots[key][current] = a.equity(marks)
        current = upcoming
        if at == end:
            break
        marks.update({s: b['o'] for s, b in opens[at].items()})
        for s in sorted(signals.get(at, ()), key=lambda x: x['symbol']):
            for a in cases.values():
                a.admit(at, opens[at], s, marks)

    results = {}
    for key, account in cases.items():
        results[':'.join(map(str, key))] = stats(account, summarize(account, marks, snapshots[key]))
    return {'input_sha256': digest, 'cases': results}


def main():
    results = {scope: run_scope(scope) for scope in ('HISTORY', 'NOVEMBER')}
    reference = json.loads((OUT.parent / 'personal-crypto-two-slots-20261207/receipt.json').read_bytes())
    for scope, result in results.items():
        for slots, name in ((1, 'PULLBACK_1'), (2, 'PULLBACK_2_FULL')):
            for slip in (10, 20):
                original = reference['scopes'][scope]['cases'][f'{name}:{slip}']
                check = result['cases'][f'STATIC:{slots}:{slip}']
                assert (check['entries'], check['net_pct'], check['months']) == (
                    original['entries'], original['net_pct'], original['months'])
    trades = {scope: {name: case.pop('trades') for name, case in data['cases'].items()}
              for scope, data in results.items()}
    raw = gzip.compress(json.dumps(trades, separators=(',', ':')).encode(), mtime=0)
    (OUT / 'trades.json.gz').write_bytes(raw)
    receipt = {'scopes': results, 'trade_receipt_sha256': sha256(raw).hexdigest(),
               'protocol_sha256': sha256((OUT / 'PROTOCOL.md').read_bytes()).hexdigest(),
               'script_sha256': sha256(Path(__file__).read_bytes()).hexdigest()}
    (OUT / 'receipt.json').write_text(json.dumps(receipt, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
