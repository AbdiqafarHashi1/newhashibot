"""Evaluate E/G against confirmed market frames provided by the prop scheduler."""
import json
import math
import sys

from crypto_prop_iteration6 import E, G, generate
from crypto_prop_idea import H, Q

TIMEFRAMES = {'15m': Q, '1h': H, '4h': 4 * H}


def evaluate(snapshot):
    at = snapshot['closedAt']
    if type(at) is not int or at <= 0 or at % Q:
        raise ValueError('expected a confirmed 15m boundary')
    frames = snapshot['frames']
    candidates = []
    trails = {}
    for symbol, series in frames.items():
        for name, width in TIMEFRAMES.items():
            bars = series[name]
            end = at // width * width
            if len(bars) < 100 or [b['t'] for b in bars] != list(range(end - len(bars)*width, end, width)):
                raise ValueError('missing or unconfirmed prop market bars')
            for b in bars:
                if any(not math.isfinite(b[k]) or b[k] <= 0 for k in ('o', 'h', 'l', 'c')):
                    raise ValueError('invalid prices')
                if not (b['l'] <= min(b['o'], b['c']) <= max(b['o'], b['c']) <= b['h']):
                    raise ValueError('invalid price geometry')
                if not math.isfinite(b['v']) or b['v'] < 0:
                    raise ValueError('invalid volume')
        signals, trailing, _ = generate(symbol, dict(frames={symbol: series}, start=at, end=at+Q))
        for s in signals:
            if s['at'] == at:
                candidates.append(dict(strategy='E' if s['strategy_id'] == E else 'G' if s['strategy_id'] == G else '',
                                       symbol=symbol, side='long' if s['side'] == 1 else 'short',
                                       reference=s['reference'], stop=s['stop'], riskCap=s.get('risk_cap')))
        if at % H == 0 and at in trailing:
            side, line = trailing[at]
            trails[symbol] = dict(direction='long' if side == 1 else 'short', supertrend=line)
    return dict(candidates=candidates, trails=trails)


if __name__ == '__main__':
    print(json.dumps(evaluate(json.load(sys.stdin)), allow_nan=False))
