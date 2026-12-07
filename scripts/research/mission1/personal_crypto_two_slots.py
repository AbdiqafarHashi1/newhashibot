"""Compare distinct-asset concurrent positions with regime-specific strategies."""
from collections import defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path

from personal_crypto_monthly_upside import (
    Account, LIMITS, PRIMARY, ROOT, SYMBOLS, Q, H, WIDTH, load, month, setup, source_offers, summarize,
)
from crypto_prop_iteration4 import adx, hourly_bars
from crypto_prop_idea import atr
from commercial_d import CONT

OUT = ROOT / 'docs/research/personal-crypto-two-slots-20261207'
RANGE = 'research.crypto-quiet-range-failed-auction'
CASES = {
    'PULLBACK_1': ('PRIMARY', 1, 0),
    'PULLBACK_2': ('PRIMARY', 2, 1),
    'PULLBACK_2_FULL': ('PRIMARY', 2, 2),
    'PAIR_1': ('PAIR', 1, 0),
    'PAIR_2': ('PAIR', 2, 1),
    'PAIR_2_FULL': ('PAIR', 2, 2),
    'PULLBACK_2_EQUAL': ('PRIMARY', 2, 1),
    'PAIR_2_EQUAL': ('PAIR', 2, 1),
    'PULLBACK_2_OPPOSITE': ('PRIMARY', 2, 1),
    'PAIR_2_OPPOSITE': ('PAIR', 2, 1),
    'RANGE_1': ('RANGE', 1, 0),
    'ROUTED_1': ('ROUTED', 1, 0),
    'ROUTED_2': ('ROUTED', 2, 1),
}


def range_offer(symbol, now, window, bar, volatility, strength):
    if strength is None or strength >= 20 or volatility <= 0:
        return None
    high = max(x['h'] for x in window)
    low = min(x['l'] for x in window)
    if not 3 * volatility <= high - low <= 7 * volatility:
        return None
    path = sum(abs(prev['c'] - current['c']) for prev, current in zip(window, window[1:]))
    if not path or abs(window[-1]['c'] - window[0]['c']) > .25 * path:
        return None
    if bar['l'] < low < bar['c'] < high and bar['c'] > bar['o'] and bar['h'] <= high:
        side, wick = 1, bar['l']
    elif bar['h'] > high > bar['c'] > low and bar['c'] < bar['o'] and bar['l'] >= low:
        side, wick = -1, bar['h']
    else:
        return None
    stop = wick - side * .25 * volatility
    risk = side * (bar['c'] - stop)
    reward = min(2.25 * risk, side * ((high + low) / 2 - bar['c']))
    if reward < 1.5 * risk or min(stop, bar['c'] + side * reward) <= 0:
        return None
    return setup(symbol, RANGE, now, side, bar['c'], stop, bar['c'] + side * reward, 24)


def regimes(data):
    states = defaultdict(dict)
    ranges = defaultdict(list)
    for symbol in SYMBOLS:
        frames = data['frames'][symbol]
        h4 = frames['4h']
        strength = adx(h4)
        for i, bar in enumerate(h4):
            if strength[i] is not None:
                previous = strength[i - 4]
                states[bar['t'] + WIDTH][symbol] = (strength[i], previous)
        hours = hourly_bars(symbol, frames)
        vola = atr(hours, 14)
        for i, bar in enumerate(hours[48:], 48):
            now = bar['t'] + H
            if not data['start'] <= now < data['end'] or bar['t']-hours[i-48]['t'] != 48*H:
                continue
            latest = states.get(now // WIDTH * WIDTH, {}).get(symbol)
            if latest:
                offer = range_offer(symbol, now, hours[i-48:i], bar, vola[i-1], latest[0])
                if offer:
                    ranges[now].append(offer)
    return states, ranges


class ConcurrentAccount(Account):
    def __init__(self, name, slots, extra_risk, slippage, data):
        self.first_risk = 1 if name.endswith('_EQUAL') else 2
        super().__init__(name, {PRIMARY, CONT, RANGE}, 5000, self.first_risk, 10, True,
                         data['specs'], data['start'], data['end'],
                         limits={**LIMITS, 'max_positions': slots,
                                 'correlated_open_risk_pct': self.first_risk + extra_risk})
        self.extra_risk = extra_risk
        self.slippage = slippage
        self.peak_positions = 0
        self.peak_admission_risk = 0.
        self.concurrent_entries = 0

    def entry_costs(self, signal):
        return .0005, self.slippage

    def admit(self, at, opens, signal, marks):
        equity = self.equity(marks)
        occupied = bool(self.positions)
        if self.name.endswith('_OPPOSITE') and any(p['side'] == signal['side'] for p in self.positions.values()):
            self.blocked['SAME_DIRECTION'] += 1
            return
        self.risk = self.extra_risk if occupied and self.limits['max_positions'] > 1 else self.first_risk
        before = self.sequence
        self.step(at, {}, opens, [signal], {}, marks)
        if self.sequence > before:
            self.concurrent_entries += occupied
            self.peak_positions = max(len(self.positions), self.peak_positions)
            reserved = sum(p['initial_risk'] for p in self.positions.values())
            self.peak_admission_risk = max(self.peak_admission_risk, 100 * reserved / equity)
            assert 100 * reserved <= self.limits['correlated_open_risk_pct'] * equity + 1e-6


def choose(lineup, pair, range_entries, states):
    primary = [s for s in pair if s['strategy_id'] == PRIMARY]
    if lineup == 'PRIMARY':
        return primary
    if lineup == 'PAIR':
        return pair
    if lineup == 'RANGE':
        return range_entries
    continuation = []
    for signal in pair:
        current, older = states.get(signal['symbol'], (None, None))
        if signal['strategy_id'] == CONT and older is not None and current >= 25 and current > older:
            continuation.append(signal)
    return primary + continuation + range_entries


def run_scope(scope):
    data, saved, digest = load(scope)
    start, end = data['start'], data['end']
    states, ranges = regimes(data)
    candidate = defaultdict(list)
    for signal in source_offers(data, saved)['selected']['swings']:
        candidate[signal['at']].append(signal)
    accounts = {(name, slip): ConcurrentAccount(name, slots, extra, slip / 10_000, data)
                for name, (_, slots, extra) in CASES.items() for slip in (10, 20)}
    opens, closes, funding = defaultdict(dict), defaultdict(dict), defaultdict(lambda: defaultdict(list))
    for symbol in SYMBOLS:
        for bar in data['frames'][symbol]['15m']:
            if start <= bar['t'] < end:
                opens[bar['t']][symbol] = bar
                closes[bar['t'] + Q][symbol] = bar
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
        for key, a in accounts.items():
            a.step(at, closes[at], {}, [], funding[at], marks)
            if upcoming != current:
                snapshots[key][current] = a.equity(marks)
        current = upcoming
        if at == end:
            break
        marks.update({s: b['o'] for s, b in opens[at].items()})
        pair = sorted(candidate.get(at, ()), key=lambda s: (s['strategy_id'], s['symbol']))
        range_entries = ranges.get(at, [])
        for (name, _), a in accounts.items():
            for signal in choose(CASES[name][0], pair, range_entries, states.get(at, {})):
                a.admit(at, opens[at], signal, marks)

    results = {}
    for (name, slip), a in accounts.items():
        case = summarize(a, marks, snapshots[name, slip])
        strategies = defaultdict(lambda: {'entries': 0, 'net_cash': 0.})
        for trade in case['trades']:
            part = strategies[trade['strategy_id']]
            part['entries'] += 1
            part['net_cash'] += trade['net']
        case.update(peak_positions=a.peak_positions, concurrent_entries=a.concurrent_entries,
                    peak_admission_risk_pct=a.peak_admission_risk, strategies=strategies,
                    blocked=dict(a.blocked), peak_lock=a.total_lock)
        results[f'{name}:{slip}'] = case
    return {'sha256': digest, 'cases': results, 'raw_range_setups': sum(map(len, ranges.values()))}


def main():
    results = {scope: run_scope(scope) for scope in ('HISTORY', 'NOVEMBER')}
    previous = json.loads((OUT.parent / 'personal-crypto-monthly-upside-20261207/receipt.json').read_bytes())
    for scope, result in results.items():
        for control, old in (('PULLBACK_1', 'PULLBACK'), ('PAIR_1', 'PAIR')):
            for slip in (10, 20):
                a = result['cases'][f'{control}:{slip}']
                b = previous['scopes'][scope]['cases'][f'{old}:{slip}']
                assert (a['months'], a['entries'], a['net_pct']) == (b['months'], b['entries'], b['net_pct'])
    trades = {scope: {key: case.pop('trades') for key, case in data['cases'].items()}
              for scope, data in results.items()}
    ledger = gzip.compress(json.dumps(trades, separators=(',', ':')).encode(), mtime=0)
    (OUT / 'trades.json.gz').write_bytes(ledger)
    receipt = {'scopes': results, 'trade_receipt_sha256': sha256(ledger).hexdigest(),
               'protocol_sha256': sha256((OUT / 'PROTOCOL.md').read_bytes()).hexdigest(),
               'script_sha256': sha256(Path(__file__).read_bytes()).hexdigest()}
    (OUT / 'receipt.json').write_text(json.dumps(receipt, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
