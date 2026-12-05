"""Matched stressed ablation of the confirmed 4H volatility breakout."""
from bisect import bisect_right
from collections import Counter
import hashlib
import json
from pathlib import Path

from crypto_prop_iteration2 import D, DAY, H, Q, ROOT, Iteration2Account, confirmation_breakout
from crypto_prop_idea import ema, run
from commercial_d import load
from prepare_crypto_validation import aggregate

OUT = ROOT / 'docs/research/crypto-prop-iteration3-20261205'
BASE = ('BTCUSDT', 'ETHUSDT', 'SOLUSDT')
REQUESTED = BASE + ('BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'AVAXUSDT', 'LINKUSDT')
LINEUPS = {'D': (D,), 'D1': ('D1',), 'D2': ('D2',), 'D3': ('D3',)}


def closed_daily(higher):
    times, closes = [], []
    for i, last in enumerate(higher):
        close_at = last['t'] + 4 * H
        if close_at % DAY or i < 5:
            continue
        first = close_at - DAY
        if [b['t'] for b in higher[i-5:i+1]] == list(range(first, close_at, 4 * H)):
            times.append(close_at)
            closes.append(last['c'])
    return times, closes


def trend_states(higher):
    times, daily = closed_daily(higher)
    fast, slow = ema(daily, 21), ema(daily, 50)
    h4_ema = ema([bar['c'] for bar in higher], 200)
    states = {}
    for bar, h4 in zip(higher, h4_ema):
        at = bar['t'] + 4 * H
        i = bisect_right(times, at) - 1
        if i < 0 or at - times[i] >= DAY:
            continue
        if bar['c'] > h4 and fast[i] > slow[i]:
            states[at] = 1
        elif bar['c'] < h4 and fast[i] < slow[i]:
            states[at] = -1
    return states


def prepare_universe(data, requested=REQUESTED):
    eligible = []
    for symbol in requested:
        fs = data['frames'].get(symbol)
        if not fs or not fs.get('4h') or not data['funding'].get(symbol) or symbol not in data['specs']:
            continue
        if '15m' not in fs and '5m' in fs:
            fs['15m'] = aggregate(fs['5m'], '5m', '15m')
        entries = [b['t'] for b in fs.get('15m', []) if data['start'] <= b['t'] < data['end']]
        if entries == list(range(data['start'], data['end'], Q)):
            eligible.append(symbol)
    if not set(BASE) <= set(eligible):
        raise ValueError('Matched baseline requires BTC, ETH and SOL')
    return tuple(eligible)


def generate(symbol, data):
    higher = data['frames'][symbol]['4h']
    candidates, trail, _ = confirmation_breakout(symbol, higher, data['start'], data['end'])
    trend = trend_states(higher)
    signals, counts = [], Counter()
    for signal in candidates:
        if symbol in BASE:
            signals.extend([signal, dict(signal, strategy_id='D1', partial_fraction=.25)])
            counts['BASE_CONFIRMED'] += 1
        if trend.get(signal['at']) == signal['side']:
            signals.append(dict(signal, strategy_id='D3', partial_fraction=.25))
            if symbol in BASE:
                signals.append(dict(signal, strategy_id='D2', partial_fraction=.25))
                counts['BASE_TREND_PASSED'] += 1
            else:
                counts['ADDED_TREND_PASSED'] += 1
        else:
            counts['BASE_TREND_BLOCKED' if symbol in BASE else 'ADDED_TREND_BLOCKED'] += 1
    return signals, trail, counts


class Iteration3Account(Iteration2Account):
    def trade_risk_dollars(self, equity):
        inherited = super().trade_risk_dollars(equity)
        return min(inherited, .01 * equity) if 'D3' in self.ids else inherited

    def runner_multiple(self, strategy):
        return 3.0 if strategy in ('D1', 'D2', 'D3') else super().runner_multiple(strategy)

    def prepare_entry(self, signal, opening, at):
        symbol = signal['symbol']
        if signal['strategy_id'] == D or symbol not in opening:
            return super().prepare_entry(signal, opening, at)
        _, slip = self.entry_costs(signal)
        entry = self.entry_price(signal, opening[symbol]['o'], slip)
        stop = entry - signal['side'] * 1.5 * signal['confirmed_atr']
        tp1 = entry + 1.5 * (entry - stop)
        return dict(signal, stop=stop, target=tp1, tp1=tp1)


def main():
    prior = json.loads((OUT.parent / 'crypto-prop-iteration2-20261205/receipt.json').read_bytes())['scopes']
    scopes = {}
    for scope, baseline in prior.items():
        data, _, digest = load(scope, REQUESTED)
        if (digest, data['start'], data['end']) != (
                baseline['input_sha256'], baseline['start'], baseline['end_exclusive']):
            raise ValueError('Iteration 2 inputs changed')
        universe = prepare_universe(data)
        comparison = {key: ids for key, ids in LINEUPS.items() if key != 'D3'}
        results = run(data, generate, comparison, Iteration3Account, (True,), directional=True)
        expanded = run(data, generate, {'D3': LINEUPS['D3']}, Iteration3Account, (True,),
                       symbols=universe, directional=True)
        results['cases'].update(expanded['cases'])
        results['candidate_funnel'] = expanded['candidate_funnel']
        results['raw_signals'] = expanded['raw_signals']
        for key, old in baseline['cases'].items():
            if key.startswith('D:'):
                case = results['cases'][key]
                if {k: v for k, v in case.items() if k not in ('directional', 'entries_by_symbol')} != old:
                    raise ValueError(f'Baseline D drift: {scope} {key}')
        scopes[scope] = {
            'start': data['start'], 'end_exclusive': data['end'], 'input_sha256': digest,
            'D3_universe': universe, 'baseline_D_reproduced': True, **results,
        }
    paths = (Path(__file__).resolve(), Path(__file__).resolve().with_name('crypto_prop_idea.py'),
             Path(__file__).resolve().with_name('crypto_prop_iteration2.py'),
             Path(__file__).resolve().with_name('commercial_d.py'),
             ROOT / 'scripts/research/gold-turbo/crypto_personal_screen.py', OUT / 'PROTOCOL.md')
    evidence = {'schema': 'crypto-prop-iteration3/v1',
                'sha256': {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths},
                'scopes': scopes}
    (OUT / 'receipt.json').write_text(json.dumps(evidence, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
