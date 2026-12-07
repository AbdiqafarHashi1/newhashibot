"""Compare right-tail exit policies and a cross-sectional swing entry."""
from collections import defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path
from statistics import median

from personal_crypto_aggressive_candidates import (
    Account, H, LIMITS, PRIMARY, Q, ROOT, SYMBOLS, atr, load, month, setup, source_offers,
)
from crypto_prop_idea import ema
from commercial_d import CONT

OUT = ROOT / 'docs/research/personal-crypto-monthly-upside-20261207'
WIDTH = 4 * H
RELATIVE = 'research.crypto-weekly-relative-trend-reclaim'
ARMS = ('PULLBACK', 'PAIR', 'RUNNER', 'TREND_RUNNER', 'RELATIVE', 'PULLBACK_RELATIVE')


def features(data):
    observations = defaultdict(dict)
    for symbol in SYMBOLS:
        rows = data['frames'][symbol]['4h']
        closes = [bar['c'] for bar in rows]
        volatility = atr(rows, 14)
        fast = ema(closes, 10)
        for i in range(42, len(rows)):
            bar, prior = rows[i], rows[i - 1]
            if bar['t'] - rows[i - 42]['t'] != 42 * WIDTH:
                continue
            path = sum(abs(closes[j] - closes[j - 1]) for j in range(i - 11, i + 1))
            observations[bar['t'] + WIDTH][symbol] = {
                'bar': bar, 'prior': prior, 'fast': fast[i], 'prior_fast': fast[i - 1],
                'atr': volatility[i], 'week': bar['c'] / closes[i - 42] - 1,
                'efficiency': (bar['c'] - closes[i - 12]) / path if path else 0,
            }
    return observations


def relative_offer(at, observed):
    if len(observed) != len(SYMBOLS):
        return None
    up = sum(o['week'] > 0 for o in observed.values())
    down = sum(o['week'] < 0 for o in observed.values())
    side = 1 if up >= 2 else -1 if down >= 2 else 0
    if not side:
        return None
    symbol = max(SYMBOLS, key=lambda s: side * observed[s]['week'])
    o = observed[symbol]
    b, p = o['bar'], o['prior']
    extreme = p['h'] if side == 1 else p['l']
    if side * (p['c'] - o['prior_fast']) > 0 or side * (b['c'] - o['fast']) <= 0:
        return None
    if side * (b['c'] - extreme) <= 0:
        return None
    invalidation = min(b['l'], p['l']) if side == 1 else max(b['h'], p['h'])
    risk = max(side * (b['c'] - invalidation) + .25 * o['atr'], 1.25 * o['atr'])
    return setup(symbol, RELATIVE, at, side, b['c'], b['c'] - side * risk,
                 b['c'] + side * 4 * risk, 120)


class MonthlyUpsideAccount(Account):
    def __init__(self, arm, slippage, data, observations):
        super().__init__(arm, {PRIMARY, RELATIVE, CONT},
                         5000, 2, 10, True, data['specs'], data['start'], data['end'],
                         limits={**LIMITS, 'max_positions': 1})
        self.arm = arm
        self.slippage = slippage
        self.observations = observations

    def entry_costs(self, signal):
        return .0005, self.slippage

    def process_bar(self, symbol, bar, at):
        position = self.positions[symbol]
        if (self.arm in ('RUNNER', 'TREND_RUNNER') and position['opened'] <= bar['t']
                and not position['partial_taken']):
            side = position['side']
            touches = side * ((bar['h'] if side == 1 else bar['l']) - position['target']) >= 0
            prior_close = bar['t'] // WIDTH * WIDTH
            prior = self.observations.get(prior_close, {}).get(symbol)
            if touches and (self.arm == 'RUNNER' or (prior and side * prior['efficiency'] >= .4)):
                fixed_target = position['target']
                position['target'] = position['runner_cap']
                position['tp1'] = fixed_target
                position['partial_fraction'] = .5
                super().process_bar(symbol, bar, at)
                if symbol in self.positions:
                    if position['partial_taken']:
                        position['partial_at'] = at
                        position['trail_close'] = position['tp1']
                    else:
                        # If the lot cannot be split, honor the original target.
                        self.exit(symbol, fixed_target, at, 'TARGET')
                return
        super().process_bar(symbol, bar, at)
        observation = self.observations.get(at, {}).get(symbol)
        if symbol not in self.positions or 'partial_at' not in position or not observation:
            return
        if observation['bar']['t'] < position['partial_at']:
            return
        side = position['side']
        position['trail_close'] = side * max(side * position['trail_close'], side * bar['c'])
        stop = position['trail_close'] - side * 3 * observation['atr']
        if side * (stop - position['stop']) > 0 and side * (bar['c'] - stop) > 0:
            position['stop'] = stop

    def admit(self, at, opens, signals, marks):
        super().step(at, {}, opens, signals, {}, marks)
        for signal in signals:
            position = self.positions.get(signal['symbol'])
            if position and position['opened'] == at and 'runner_cap' not in position:
                side = signal['side']
                position['runner_cap'] = max(0, signal['reference'] + side * 12 * abs(
                    signal['reference'] - signal['stop']))


def summarize(account, marks, marks_by_month):
    report = account.finish(marks)
    marks_by_month[month(account.end - 1)] = account.balance
    monthly = {}
    previous = account.initial
    for key, equity in sorted(marks_by_month.items()):
        monthly[key] = round(100 * (equity / previous - 1), 4)
        previous = equity
    natural = [d for d in account.decisions if d['reason'] != 'TERMINAL_CLOSE']
    return {
        'months': monthly, 'net_pct': report['return_pct'],
        'max_dd_pct': report['close_sampled_drawdown_pct'], 'entries': account.sequence,
        'natural_exits': len(natural), 'profit_factor': report['profit_factor'],
        'fees': report['commission_money'], 'events': dict(account.events),
        'best_trade_cash': max((d['net'] for d in natural), default=None),
        'trades': account.decisions,
    }


def run_scope(scope):
    data, saved, digest = load(scope)
    start, end = data['start'], data['end']
    observations = features(data)
    swings = defaultdict(list)
    for signal in source_offers(data, saved)['selected']['swings']:
        swings[signal['at']].append(signal)
    relative = {at: signal for at, o in observations.items()
                if start <= at < end and (signal := relative_offer(at, o))}
    cases = {(arm, bps): MonthlyUpsideAccount(arm, bps / 10_000, data, observations)
             for arm in ARMS for bps in (10, 20)}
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
        for key, a in cases.items():
            a.step(at, closes[at], {}, [], funding[at], marks)
            if upcoming != current:
                snapshots[key][current] = a.equity(marks)
        current = upcoming
        if at == end:
            break
        marks.update({s: b['o'] for s, b in opens[at].items()})
        pair = sorted(swings[at], key=lambda s: (s['strategy_id'], s['symbol']))
        primary = [s for s in pair if s['strategy_id'] == PRIMARY]
        contender = [relative[at]] if at in relative else []
        for (arm, _), a in cases.items():
            signals = (pair if arm == 'PAIR' else contender if arm == 'RELATIVE' else
                       primary + contender if arm == 'PULLBACK_RELATIVE' else primary)
            if signals:
                # Preserve the control's order and per-offer execution accounting.
                for signal in signals:
                    a.admit(at, opens[at], [signal], marks)

    receipts = {f'{arm}:{bps}': summarize(a, marks, snapshots[arm, bps])
                for (arm, bps), a in cases.items()}
    return {'input_sha256': digest, 'start': start, 'end_exclusive': end, 'cases': receipts}


def main():
    results = {scope: run_scope(scope) for scope in ('HISTORY', 'NOVEMBER')}
    reference = json.loads((OUT.parent / 'personal-crypto-aggressive-20261207/receipt.json').read_bytes())
    for scope, result in results.items():
        control = reference['scopes'][scope]
        for name, old in (('PULLBACK', 'PRIMARY'), ('PAIR', 'SWINGS')):
            current = result['cases'][f'{name}:10']
            prior = control['cases'][f'{old}:2:10:1']
            assert current['months'] == prior['months']
            assert current['entries'] == prior['entries']
            assert abs(current['net_pct'] - prior['net_pct']) < 1e-9
    comparison = {
        key: {'positive_full_months': sum(r > 0 for r in case['months'].values()),
              'median_full_month_pct': median(case['months'].values()),
              'best_full_month_pct': max(case['months'].values()),
              'worst_full_month_pct': min(case['months'].values())}
        for key, case in results['HISTORY']['cases'].items()
    }
    receipt = {'scopes': results, 'full_month_comparison': comparison,
               'protocol_sha256': sha256((OUT / 'PROTOCOL.md').read_bytes()).hexdigest(),
               'script_sha256': sha256(Path(__file__).read_bytes()).hexdigest()}
    trades = {scope: {key: case.pop('trades') for key, case in result['cases'].items()}
              for scope, result in results.items()}
    trade_data = gzip.compress(json.dumps(trades, separators=(',', ':')).encode(), mtime=0)
    (OUT / 'trades.json.gz').write_bytes(trade_data)
    receipt['trade_receipt_sha256'] = sha256(trade_data).hexdigest()
    (OUT / 'receipt.json').write_text(json.dumps(receipt, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
