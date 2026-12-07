"""Fixed 1% level-rejection replay and existing 5R swing trade attribution."""
from collections import Counter, defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path
from statistics import median

from crypto_prop_idea import D, ema
from personal_crypto_doubling import CACHE, WINDOWS, H, Q, WIDTH, PRIMARY, ROOT, SYMBOLS
from personal_crypto_doubling import generate_primary, load, month, setup, summarize, SizedAccount

OUT = ROOT / 'docs/research/personal-crypto-level-rejection-20261207'
PREVIOUS = OUT.parent / 'personal-crypto-doubling-20261207'
SID = 'research.crypto-repeated-level-rejection-15m'


def levels(bars):
    pivots = {1: [], -1: []}
    trend = zip(ema([b['c'] for b in bars], 20), ema([b['c'] for b in bars], 50))
    for i, (fast, slow) in enumerate(trend):
        now = bars[i]['t'] + WIDTH
        for side, key in ((1, 'l'), (-1, 'h')):
            pivots[side] = [(at, p) for at, p in pivots[side] if now - at <= 7 * D]
            if i >= 4:
                pivot = bars[i - 2][key]
                if all(side * (bars[j][key] - pivot) > 0 for j in (i - 4, i - 3, i - 1, i)):
                    pivots[side].append((bars[i - 2]['t'], pivot))
        paired = []
        for side, points in pivots.items():
            for j, (at, value) in enumerate(points):
                for old_at, old in reversed(points[:j]):
                    if at - old_at >= 12 * H and abs(value / old - 1) <= .0025:
                        paired.append((side, (value + old) / 2, at))
                        break
        yield now, (fast > slow) - (fast < slow), paired


def proposal(symbol, at, bar, side, level, level_at, trend):
    edge = bar['l'] if side == 1 else bar['h']
    span = bar['h'] - bar['l']
    wick = side * ((min(bar['o'], bar['c']) if side == 1 else max(bar['o'], bar['c'])) - edge)
    if not span or wick < .4 * span or side * (bar['o'] - level) < 0:
        return None
    if not -.0025 <= side * (edge / level - 1) <= .0015:
        return None
    entry = bar['c']
    if side * (entry / level - 1) < .001 or side * (entry - bar['o']) <= 0:
        return None
    stop = edge - side * .001 * entry
    distance = side * (entry - stop) / entry
    if not .0025 <= distance <= .0075:
        return None
    return setup(symbol, SID, at, side, entry, stop, entry * (1 + side * .01), 6) | {
        'level_id': (symbol, side, level_at), 'wick': wick / span, 'distance': distance, 'aligned': side == trend,
    }


class Intraday(SizedAccount):
    def __init__(self, bps, data):
        super().__init__(1, 0, bps / 10_000, data)
        self.ids = {SID}
        self.today = Counter()
        self.seen = set()

    def try_enter(self, at, offers, opens, marks):
        day = at // D
        for signal in offers:
            key = (day, signal['level_id'])
            if self.positions or self.today[day] >= 3:
                return
            if key in self.seen:
                continue
            price = opens[signal['symbol']]['o']
            if abs(price / signal['reference'] - 1) > .0015:
                continue
            side = signal['side']
            entry = self.entry_price(signal, price, self.slippage)
            if not .0025 <= side * (entry - signal['stop']) / entry <= .0075:
                continue
            target = entry * (1 + side * .01)
            before = self.sequence
            self.admit(at, opens, signal | {'target': target, 'tp1': target, 'reference': entry}, marks)
            if self.sequence > before:
                self.today[day] += 1
                self.seen.add(key)


def run(data):
    start, end = data['start'], data['end']
    opens, closes, rates, offers = defaultdict(dict), defaultdict(dict), defaultdict(lambda: defaultdict(list)), defaultdict(list)
    for symbol in SYMBOLS:
        frames = data['frames'][symbol]
        states = {at: (trend, zones) for at, trend, zones in levels(frames['4h'])}
        for bar in frames['15m']:
            t, at = bar['t'], bar['t'] + Q
            if start <= t < end:
                opens[t][symbol] = bar
                closes[at][symbol] = bar
            if start <= at < end:
                trend, zones = states.get(at // WIDTH * WIDTH, (0, []))
                for side, level, level_at in zones:
                    candidate = proposal(symbol, at, bar, side, level, level_at, trend)
                    if candidate:
                        offers[at].append(candidate)
        for rate in data['funding'][symbol]:
            at = int(rate['fundingTime'])
            if start <= at < end:
                rates[at][symbol].append(rate)
    accounts = {(mode, bps): Intraday(bps, data) for mode in ('ALL', 'TREND') for bps in (10, 20)}
    marks, snapshots = {}, defaultdict(dict)
    current = month(start)
    for at in sorted(set(opens) | set(closes) | set(rates)):
        marks.update({s: b['c'] for s, b in closes[at].items()})
        if not marks:
            marks.update({s: b['o'] for s, b in opens[at].items()})
        upcoming = month(at)
        for key, account in accounts.items():
            account.step(at, closes[at], {}, [], rates[at], marks)
            if current != upcoming:
                snapshots[key][current] = account.equity(marks)
        current = upcoming
        if at == end:
            break
        marks.update({s: b['o'] for s, b in opens[at].items()})
        proposals = sorted(offers[at], key=lambda s: (-s['wick'], s['distance'], s['symbol'], s['level_id']))
        for (mode, _), account in accounts.items():
            eligible = [s for s in proposals if s['symbol'] in opens[at] and (mode == 'ALL' or s['aligned'])]
            account.try_enter(at, eligible, opens[at], marks)
    results = {}
    for key, account in accounts.items():
        case = summarize(account, marks, snapshots[key])
        trades = case.pop('trades')
        result = case | {'peak_lock': account.total_lock, 'day_frequency': {count: sum(account.today[day] == count for day in range(start // D, end // D))
                                            for count in range(4)},
                         'target_hits': sum(t['reason'] == 'TARGET' for t in trades),
                         'win_pct': 100 * sum(t['net'] > 0 for t in trades) / len(trades) if trades else None}
        results[f'{key[0]}:{key[1]}'] = result
    return {'proposal_dates': len({t // D for t, o in offers.items() if o}), 'cases': results}


def swing_stats(trades, signals):
    plans = {(s['symbol'], s['at']): s for s in signals if s['strategy_id'] == PRIMARY}
    moves = [100 * abs(plans[t['symbol'], t['opened']]['target'] / plans[t['symbol'], t['opened']]['reference'] - 1)
             for t in trades]
    holding = [t['holding_minutes'] / 60 for t in trades]
    return {'entries': len(trades), 'planned_target_pct': [min(moves), median(moves), max(moves)],
            'holding_hours': [min(holding), median(holding), max(holding)],
            'within_24h': sum(h <= 24 for h in holding), 'target_hits': sum(t['reason'] == 'TARGET' for t in trades)}


def main():
    data, saved, digest = load('HISTORY')
    prior = json.loads(gzip.decompress((PREVIOUS / 'trades.json.gz').read_bytes()))
    outputs = {}
    for name in ('DEVELOPMENT', *WINDOWS):
        if name != 'DEVELOPMENT':
            raw = (CACHE / f'{name}.json').read_bytes()
            data, digest = json.loads(raw), sha256(raw).hexdigest()
            saved = generate_primary(data)
        outputs[name] = run(data) | {'input_sha256': digest, 'swing_2pct': swing_stats(prior[name]['PULLBACK_2:10'], saved)}
    (OUT / 'receipt.json').write_text(json.dumps(outputs, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
