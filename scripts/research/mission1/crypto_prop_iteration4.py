"""Research-only Fast-Pass account replay for E, F and G."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
from statistics import mean

from crypto_prop_idea import CAPITAL, D as DAY, H, Q, IdeaAccount, atr, ema, rsi, run, wilder
from crypto_prop_iteration3 import ROOT, prepare_universe
from commercial_d import load
from prepare_crypto_validation import aggregate

OUT = ROOT / 'docs/research/crypto-prop-iteration4-20261205'
E, F, G = 'E_CAPITULATION', 'F_NY_RANGE', 'G_SUPERTREND'
LINEUPS = {'E': (E,), 'F': (F,), 'G': (G,), 'EFG': (E, F, G)}


def adx(bars, period=14):
    higher, lower = [], []
    for old, bar in zip(bars, bars[1:]):
        up, down = bar['h'] - old['h'], old['l'] - bar['l']
        higher.append(up if up > max(0, down) else 0)
        lower.append(down if down > max(0, up) else 0)
    plus, minus = wilder(higher, period), wilder(lower, period)
    # Smoothed +DI and -DI have the same true-range denominator, which cancels in DX.
    dx = [100 * abs(p - m) / (p + m) if p + m else 0 for p, m in
          zip(plus[period-1:], minus[period-1:])]
    return ([None] * min(period, len(bars)) + wilder(dx, period))[:len(bars)]


def make_signal(symbol, strategy, at, side, close, stop, reward, hold=365 * DAY, **extra):
    return dict(symbol=symbol, strategy_id=strategy, at=at, side=side, reference=close,
                stop=stop, reward_r=reward, partial_fraction=0., maximum_hold_ms=hold, **extra)


def capitulation(symbol, bars, start, end, eligible=None):
    volatility, strength = atr(bars, 14), rsi(bars)
    for i in range(20, len(bars)):
        bar, climax = bars[i], bars[i-1]
        at = bar['t'] + Q
        if not start <= at < end:
            continue
        if eligible is not None and not eligible(at):
            continue
        value, index = volatility[i-1], strength[i-1]
        if value is None or index is None or value <= 0:
            continue
        displacement = climax['c'] - bars[i-13]['c']
        side = 1 if displacement < -2.5 * value and index < 25 else (
            -1 if displacement > 2.5 * value and index > 78 else 0)
        if not side or side * (bar['c'] - bar['o']) <= 0 or side * (bar['c'] - climax['c']) <= 0:
            continue
        if bar['v'] <= 2.2 * mean(old['v'] for old in bars[i-20:i]):
            continue
        excursion = bars[i-12:i]
        wick = min(b['l'] for b in excursion) if side == 1 else max(b['h'] for b in excursion)
        yield make_signal(symbol, E, at, side, bar['c'], wick - side * .4 * value, 2.5)


def ny_breakout(symbol, bars, start, end):
    volatility, strength = atr(bars, 14), adx(bars)
    by_open = {b['t']: b for b in bars}
    for i in range(20, len(bars)):
        bar = bars[i]
        at = bar['t'] + Q
        day = at // DAY * DAY
        if not start <= at < end or not day + 14 * H <= at < day + 17 * H:
            continue
        if strength[i] is None or strength[i] <= 22 or not volatility[i]:
            continue
        range_start = day + 13 * H + 2 * Q
        if range_start + Q not in by_open or range_start not in by_open or bar['t'] < day + 14 * H:
            continue
        first, second = by_open[range_start], by_open[range_start + Q]
        high, low = max(first['h'], second['h']), min(first['l'], second['l'])
        previous = bars[i-1]['c']
        side = 1 if previous <= high < bar['c'] else -1 if previous >= low > bar['c'] else 0
        if not side or bar['v'] <= 1.4 * mean(old['v'] for old in bars[i-20:i]):
            continue
        midpoint = (high + low) / 2
        hold = day + 20 * H + 2 * Q - at
        yield make_signal(symbol, F, at, side, bar['c'], midpoint, 2.8, hold,
                          risk_cap=1.2 * volatility[i])


def supertrend(bars, period=10, multiple=3.0):
    width = atr(bars, period)
    side = None
    upper = lower = None
    output = [None] * len(bars)
    for i in range(period-1, len(bars)):
        bar = bars[i]
        midpoint = (bar['h'] + bar['l']) / 2
        basic_upper, basic_lower = midpoint + multiple * width[i], midpoint - multiple * width[i]
        if side is None:
            upper, lower, side = basic_upper, basic_lower, -1
        else:
            previous = bars[i-1]['c']
            upper = basic_upper if basic_upper < upper or previous > upper else upper
            lower = basic_lower if basic_lower > lower or previous < lower else lower
            if side == -1 and bar['c'] > upper:
                side = 1
            elif side == 1 and bar['c'] < lower:
                side = -1
        output[i] = (side, lower if side == 1 else upper)
    return output


def momentum(symbol, bars, start, end, eligible=None):
    trend = supertrend(bars)
    average, volatility = ema([b['c'] for b in bars], 100), atr(bars, 14)
    offers, trail = [], {}
    for i, bar in enumerate(bars):
        if trend[i] is None:
            continue
        at = bar['t'] + H
        side, stop = trail[at] = trend[i]
        if i < 99 or not start <= at < end or not volatility[i]:
            continue
        if eligible is not None and not eligible(at):
            continue
        if trend[i-1][0] == side or side * (bar['c'] - average[i]) <= 0:
            continue
        if bar['v'] <= 1.3 * mean(old['v'] for old in bars[i-20:i]):
            continue
        offers.append(make_signal(symbol, G, at, side, bar['c'], stop, None,
                                  risk_cap=1.8 * volatility[i], trailing_only=True))
    return offers, trail


def hourly_bars(symbol, frames):
    bars = frames['15m']
    by_hour = {b['t']: b for b in aggregate(bars, '15m', '1h')}
    by_hour.update({b['t']: b for b in frames.get('1h', [])})
    hourly = [by_hour[at] for at in sorted(by_hour)]
    if any(b['t'] - a['t'] != H for a, b in zip(hourly, hourly[1:])):
        raise ValueError(f'Gapped H1 input for {symbol}')
    return hourly


def generate(symbol, data):
    frames = data['frames'][symbol]
    bars = frames['15m']
    hourly = hourly_bars(symbol, frames)
    start, end = data['start'], data['end']
    g, trail = momentum(symbol, hourly, start, end)
    offers = [*capitulation(symbol, bars, start, end), *ny_breakout(symbol, bars, start, end), *g]
    return offers, trail, Counter(s['strategy_id'] for s in offers)


class FastPassAccount(IdeaAccount):
    daily_loss_pct = 2.5
    cooldown_after_losses = 0
    min_challenge_days = 0

    def trade_risk_dollars(self, equity):
        nominal = 500 if equity >= 25_375 else 312.50
        open_risk = sum(p['initial_risk'] for p in self.positions.values())
        return min(nominal, equity * self.limits['correlated_open_risk_pct'] / 100 - open_risk)

    def prepare_entry(self, signal, opening, at):
        symbol, side, stop = signal['symbol'], signal['side'], signal['stop']
        if symbol not in opening:
            return signal
        _, slip = self.entry_costs(signal)
        entry = self.entry_price(signal, opening[symbol]['o'], slip)
        if 'risk_cap' in signal:
            distance = min(side * (entry - stop), signal['risk_cap'])
            stop = entry - side * distance
        if side * (entry - stop) <= 0:
            self.blocked['GAP_INVALIDATES_GEOMETRY'] += 1
            return None
        reward = signal['reward_r']
        target = entry + (entry - stop) * reward if reward is not None else None
        return dict(signal, stop=stop, target=target, tp1=target)

    def process_bar(self, symbol, bar, at):
        super().process_bar(symbol, bar, at)
        position = self.positions.get(symbol)
        if not position or position['strategy_id'] != G or position['opened'] > bar['t']:
            return
        trend = self.trailing.get(symbol, {}).get(at)
        if trend is None:
            return
        side, line = trend
        if side != position['side']:
            self.exit(symbol, bar['c'], at, 'SUPERTREND_FLIP')
        elif side * (line - position['stop']) > 0:
            position['stop'] = line


def main():
    previous = json.loads((OUT.parent / 'crypto-prop-iteration3-20261205/receipt.json').read_bytes())['scopes']
    scopes = {}
    for scope, original in previous.items():
        # All retained liquid contracts may qualify, including ADA and LTC in November.
        data, _, digest = load(scope, symbols=None)
        if (digest, data['start'], data['end']) != (
                original['input_sha256'], original['start'], original['end_exclusive']):
            raise ValueError('Iteration 3 data changed')
        symbols = prepare_universe(data, tuple(data['frames']))
        cases = run(data, generate, LINEUPS, FastPassAccount, (True,), symbols=symbols,
                    directional=True, payoff=True, phases=('PHASE_1', 'FUNDED'))
        scopes[scope] = dict(start=data['start'], end_exclusive=data['end'], input_sha256=digest,
                             symbols=symbols, **cases)
    paths = (Path(__file__).resolve(), Path(__file__).resolve().with_name('crypto_prop_idea.py'),
             Path(__file__).resolve().with_name('crypto_prop_iteration3.py'),
             Path(__file__).resolve().with_name('commercial_d.py'),
             ROOT / 'scripts/research/gold-turbo/prepare_crypto_validation.py',
             ROOT / 'scripts/research/gold-turbo/crypto_personal_screen.py', OUT / 'PROTOCOL.md')
    receipt = {'schema': 'crypto-prop-iteration4/v1',
               'sha256': {str(p.relative_to(ROOT)): sha256(p.read_bytes()).hexdigest() for p in paths},
               'scopes': scopes}
    (OUT / 'receipt.json').write_text(json.dumps(receipt, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
