"""Compare staggered swing management with a separate cost-filtered scalp."""
from collections import defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path

from personal_crypto_exit_ladder import ExitAccount, net_stop
from personal_crypto_two_slots import PRIMARY, ROOT, SYMBOLS, H, Q, load, month, setup, source_offers, summarize
from crypto_prop_idea import Account
from crypto_personal_screen import floor_step

OUT = ROOT / 'docs/research/personal-crypto-managed-scalp-20261207'
SCALP = 'research.crypto-btc-lag-catchup'
ARMS = ('STATIC', 'QUARTER_BE', 'QUARTER_TRAIL', 'SCALP', 'STATIC_SCALP')


def scalp_offers(data):
    quarters = {symbol: {b['t'] + Q: b for b in data['frames'][symbol]['15m']} for symbol in SYMBOLS}
    for now, btc in quarters['BTCUSDT'].items():
        previous = now - 3 * Q
        if not data['start'] <= now < data['end'] or previous not in quarters['BTCUSDT']:
            continue
        move = btc['c'] / quarters['BTCUSDT'][previous]['c'] - 1
        if abs(move) < .008:
            continue
        side = 1 if move > 0 else -1
        opportunities = []
        for symbol in ('ETHUSDT', 'SOLUSDT'):
            series = quarters[symbol]
            if now not in series or previous not in series:
                continue
            bar = series[now]
            relative = side * (bar['c'] / series[previous]['c'] - 1)
            if not -.0025 <= relative <= .65 * abs(move) or side * (bar['c'] / bar['o'] - 1) < .0012:
                continue
            opportunities.append((relative, symbol, bar['c']))
        if opportunities:
            _, symbol, price = min(opportunities)
            yield setup(symbol, SCALP, now, side, price, price * (1 - side * .0045),
                        price * (1 + side * .008), 1.5)


class ManagedAccount(ExitAccount):
    def __init__(self, arm, slip, data):
        super().__init__(arm, 2, slip, data)
        self.ids.add(SCALP)
        self.reductions = 0

    def admit(self, at, opens, signal, marks):
        if signal['strategy_id'] != SCALP:
            super().admit(at, opens, signal, marks)
            return
        symbol = signal['symbol']
        if symbol not in opens or any(p['strategy_id'] == SCALP for p in self.positions.values()):
            return
        opening = opens[symbol]['o']
        if abs(opening / signal['reference'] - 1) > .001:
            self.blocked['SCALP_CHASE'] += 1
            return
        direction = signal['side']
        fee, slip = self.entry_costs(signal)
        entry = self.entry_price(signal, opening, slip)
        take_profit = signal['target'] * (1 - direction * slip)
        if (direction * (take_profit - entry) - (entry + take_profit) * fee) / entry < .0025:
            self.blocked['SCALP_NET_ROOM'] += 1
            return
        self.risk = .5
        self.step(at, {}, opens, [signal], {}, marks)
        position = self.positions.get(symbol)
        if position and position['opened'] == at and 'unit_r' not in position:
            position['unit_r'] = direction * (position['entry'] - position['initial_stop'])

    def process_bar(self, symbol, bar, at):
        if self.name not in ('QUARTER_BE', 'QUARTER_TRAIL'):
            super().process_bar(symbol, bar, at)
            return
        position = self.positions[symbol]
        if position['opened'] > bar['t']:
            return
        Account.process_bar(self, symbol, bar, at)
        if symbol not in self.positions:
            return
        direction, unit = position['side'], position['unit_r']
        current_r = direction * (bar['c'] - position['entry']) / unit
        best = max(current_r, position.get('best_close_r', 0))
        position['best_close_r'] = best
        if not position['partial_taken'] and current_r >= 1.5:
            qty = floor_step(.25 * position['qty'], position['step'])
            if qty >= position['minimum_qty'] and position['qty'] - qty >= position['minimum_qty']:
                self.exit(symbol, bar['c'], at, 'QUARTER_CLOSE', quantity=qty)
                position['partial_taken'] = True
                self.reductions += 1
        if not position['partial_taken']:
            return
        desired = net_stop(position, 0 if best >= 2.75 else -.5 * unit)
        if self.name == 'QUARTER_TRAIL' and best >= 2.75:
            trail = position['entry'] + direction * (best - 2) * unit
            desired = max((desired, trail), key=lambda px: direction * px)
        desired = self.round_price(position, desired)
        if direction * (desired - position['stop']) > 0 and direction * (bar['c'] - desired) > 0:
            position['stop'] = desired


def run_scope(scope):
    data, saved, digest = load(scope)
    start, end = data['start'], data['end']
    swing = defaultdict(list)
    for signal in source_offers(data, saved)['selected']['swings']:
        if signal['strategy_id'] == PRIMARY:
            swing[signal['at']].append(signal)
    scalp = {signal['at']: signal for signal in scalp_offers(data)}
    pairs = {(arm, slip): ManagedAccount(arm, slip / 10_000, data) for arm in ARMS for slip in (10, 20)}
    opens, closes, funding = defaultdict(dict), defaultdict(dict), defaultdict(lambda: defaultdict(list))
    for symbol in SYMBOLS:
        for bar in data['frames'][symbol]['15m']:
            if start <= bar['t'] < end:
                opens[bar['t']][symbol] = bar
                closes[bar['t'] + Q][symbol] = bar
        for item in data['funding'][symbol]:
            funding[int(item['fundingTime'])][symbol].append(item)
    marks, snapshots = {}, defaultdict(dict)
    current = month(start)
    for at in sorted(set(opens) | set(closes) | set(funding)):
        if not start <= at <= end:
            continue
        marks.update({s: b['c'] for s, b in closes[at].items()})
        upcoming = month(at)
        for key, a in pairs.items():
            a.step(at, closes[at], {}, [], funding[at], marks)
            if upcoming != current:
                snapshots[key][current] = a.equity(marks)
        current = upcoming
        if at == end:
            break
        marks.update({s: b['o'] for s, b in opens[at].items()})
        ordered = sorted(swing.get(at, ()), key=lambda s: s['symbol'])
        for (arm, _), a in pairs.items():
            if arm != 'SCALP':
                for s in ordered:
                    a.admit(at, opens[at], s, marks)
            if arm in ('SCALP', 'STATIC_SCALP') and at in scalp:
                a.admit(at, opens[at], scalp[at], marks)

    results = {}
    for key, a in pairs.items():
        result = summarize(a, marks, snapshots[key])
        trades = result['trades']
        sleeve = [t for t in trades if t['strategy_id'] == SCALP]
        result.update(reductions=a.reductions, scalp_entries=len(sleeve),
                      scalp_net=sum(t['net'] for t in sleeve),
                      active_days=len({t['opened'] // (24 * H) for t in trades}),
                      win_rate_pct=100 * sum(t['net'] > 0 for t in trades) / len(trades) if trades else None,
                      blocked=dict(a.blocked))
        results[f'{key[0]}:{key[1]}'] = result
    return {'input_sha256': digest, 'scalp_offers': len(scalp), 'cases': results}


def main():
    results = {scope: run_scope(scope) for scope in ('HISTORY', 'NOVEMBER')}
    previous = json.loads((OUT.parent / 'personal-crypto-exits-20261207/receipt.json').read_bytes())
    for scope, result in results.items():
        for slip in (10, 20):
            a = result['cases'][f'STATIC:{slip}']
            b = previous['scopes'][scope]['cases'][f'STATIC:2:{slip}']
            assert (a['net_pct'], a['entries'], a['months']) == (b['net_pct'], b['entries'], b['months'])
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
