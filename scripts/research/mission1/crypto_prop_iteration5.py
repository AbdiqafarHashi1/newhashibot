"""Research-only E/G routing and funded equity floor."""
from bisect import bisect_right
from collections import Counter
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path

from crypto_prop_idea import CAPITAL, D as DAY, H, month, run
from crypto_prop_iteration3 import ROOT, prepare_universe
from crypto_prop_iteration4 import E, G, FastPassAccount, adx, capitulation, hourly_bars, momentum
from commercial_d import load

OUT = ROOT / 'docs/research/crypto-prop-iteration5-20261205'
LINEUPS = {'EG_ROUTED': (E, G)}


class RegimeRouter:
    def __init__(self, four_hour, hourly):
        self.h4_times, self.h4_adx = self.closed_series(four_hour, 4 * H)
        self.h1_times, self.h1_adx = self.closed_series(hourly, H)

    @staticmethod
    def closed_series(bars, width):
        times = [bar['t'] + width for bar in bars]
        if any(b - a != width for a, b in zip(times, times[1:])):
            raise ValueError('Regime ADX input is not continuous')
        return times, adx(bars)

    @staticmethod
    def known_adx(at, times, values, width):
        i = bisect_right(times, at) - 1
        return values[i] if i >= 0 and at - times[i] < width else None

    def strategy_at(self, at):
        higher = self.known_adx(at, self.h4_times, self.h4_adx, 4 * H)
        if higher is None:
            return None
        if higher >= 25:
            return G
        hourly = self.known_adx(at, self.h1_times, self.h1_adx, H)
        return E if hourly is not None and hourly < 38 else None


def generate(symbol, data):
    frames = data['frames'][symbol]
    start, end = data['start'], data['end']
    hourly = hourly_bars(symbol, frames)
    router = RegimeRouter(frames['4h'], hourly)
    e = capitulation(symbol, frames['15m'], start, end, lambda at: router.strategy_at(at) == E)
    g, trail = momentum(symbol, hourly, start, end, lambda at: router.strategy_at(at) == G)
    signals = [*e, *g]
    return signals, trail, Counter(s['strategy_id'] for s in signals)


class RoutedAccount(FastPassAccount):
    initial_month_floor_pct = -2.5
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.policy_month = self.cycle.key
        self.floor_armed = False
        self.floor_locked = False
        self.floor_history = []

    def armed_floor_reference(self):
        return self.cycle.reference

    def monthly_floor(self):
        return self.armed_floor_reference() * 1.01 if self.floor_armed else self.cycle.reference * (1 + self.initial_month_floor_pct / 100)

    def trade_risk_dollars(self, equity):
        risk = super().trade_risk_dollars(equity)
        if self.phase != 'FUNDED':
            return risk
        open_risk = sum(p['initial_risk'] for p in self.positions.values())
        return min(risk, equity - self.monthly_floor() - open_risk)

    def account_floor_locked(self, at, marks, adverse_equity):
        if self.phase != 'FUNDED':
            return False
        new_month = self.policy_month != self.cycle.key
        if new_month:
            self.policy_month = self.cycle.key
            self.floor_armed = False
            self.floor_locked = False
        if self.cycle.target_at is not None or self.floor_locked:
            return self.floor_locked

        equity = self.equity(marks)
        tested_equity = equity if new_month else min(equity, adverse_equity)
        if tested_equity <= self.monthly_floor():
            self.floor_locked = True
            floor_pct = 1.0 if self.floor_armed else self.initial_month_floor_pct
            self.flatten(marks, at, 'FUNDED_MONTH_FLOOR')
            self.events['FUNDED_MONTH_FLOOR_LOCK'] += 1
            self.floor_history.append(dict(
                month=self.cycle.key, at=at, action='FLOOR_LOCK', floor_pct=floor_pct,
                observed_pct=100 * (tested_equity / self.cycle.reference - 1),
                booked_pct=100 * (self.balance / self.cycle.reference - 1)))
            return True

        if not self.floor_armed and equity >= 1.035 * self.armed_floor_reference():
            self.floor_armed = True
            self.floor_history.append(dict(
                month=self.cycle.key, at=at, action='FLOOR_RAISED', floor_pct=1.0,
                observed_pct=100 * (equity / self.cycle.reference - 1)))
        return False

    def flatten(self, marks, at, reason):
        super().flatten(marks, at, reason)
        self.max_static = max(self.max_static, 100 * (1 - self.equity(marks) / CAPITAL))

    def research_details(self):
        targets = {}
        cycles = [*self.cycles, self.cycle.__dict__] if self.phase == 'FUNDED' else []
        locks = [c['target_at'] for c in cycles if c['target_at'] is not None]
        if self.challenge_at is not None:
            locks.append(self.challenge_at)
        for at in locks:
            days = {d['opened'] // DAY for d in self.decisions
                    if d['opened'] <= at and (self.phase != 'FUNDED' or month(d['opened']) == month(at))}
            targets[str(at)] = len(days)
        by_strategy = Counter(d['strategy_id'] for d in self.decisions)
        return dict(entries_by_strategy={s: by_strategy[s] for s in (E, G)},
                    target_active_days=targets, monthly_floor_events=self.floor_history,
                    micro_filler_orders_simulated=0)


def micro_lot_check(data, phase_case):
    at = phase_case['phase_target_at']
    if at is None:
        return dict(status='NO_PHASE_TARGET')
    needed = max(0, 5 - phase_case['target_active_days'][str(at)])
    if not needed:
        return dict(status='FIVE_ACTIVE_DAYS_ALREADY_MET')
    symbol = 'BTCUSDT'
    specs = {item['filterType']: item for item in data['specs'][symbol]['filters']}
    lot = specs.get('MARKET_LOT_SIZE') or specs['LOT_SIZE']
    qty = Decimal('0.001')
    step = Decimal(lot['stepSize']) or Decimal(specs['LOT_SIZE']['stepSize'])
    valid_lot = Decimal(lot['minQty']) <= qty <= Decimal(lot['maxQty']) and qty % step == 0
    minimum = Decimal(specs['MIN_NOTIONAL']['notional'])
    opens = {bar['t']: bar['o'] for bar in data['frames'][symbol]['15m']}
    checks = []
    for day in range(at // DAY + 1, at // DAY + needed + 1):
        noon = day * DAY + 12 * H
        opening = opens.get(noon) if noon < data['end'] else None
        notional = qty * Decimal(str(opening)) if opening is not None else None
        checks.append(dict(at=noon, open_quote=opening,
                           nominal_notional=float(notional) if notional is not None else None,
                           clears_snapshot_filters=bool(valid_lot and notional is not None and notional >= minimum)))
    return dict(status='UNVERIFIED_65S_AND_FIRM_DAY_CREDIT', days_needed=needed,
                lot_quantity=float(qty), min_notional=float(minimum), snapshot_checks=checks,
                credited_days=0)


def main():
    prior = json.loads((OUT.parent / 'crypto-prop-iteration4-20261205/receipt.json').read_bytes())['scopes']
    scopes = {}
    for scope, previous in prior.items():
        data, _, digest = load(scope, symbols=None)
        if (digest, data['start'], data['end']) != (
                previous['input_sha256'], previous['start'], previous['end_exclusive']):
            raise ValueError('Iteration 4 inputs changed')
        symbols = prepare_universe(data, tuple(data['frames']))
        if list(symbols) != previous['symbols']:
            raise ValueError('Iteration 4 universe changed')
        result = run(data, generate, LINEUPS, RoutedAccount, (True,), symbols=symbols,
                     directional=True, payoff=True, phases=('PHASE_1', 'FUNDED'))
        scopes[scope] = dict(start=data['start'], end_exclusive=data['end'], input_sha256=digest,
                             symbols=symbols,
                             micro_lot_check=micro_lot_check(data, result['cases']['EG_ROUTED:PHASE_1:stress']),
                             **result)
    source = Path(__file__).resolve()
    files = [source, OUT / 'PROTOCOL.md', ROOT / 'scripts/research/gold-turbo/crypto_personal_screen.py',
             ROOT / 'scripts/research/gold-turbo/prepare_crypto_validation.py']
    files.extend(source.with_name(name) for name in (
        'crypto_prop_idea.py', 'crypto_prop_iteration4.py', 'crypto_prop_iteration3.py', 'commercial_d.py'))
    result = dict(schema='crypto-prop-iteration5/v1',
                  sha256={str(p.relative_to(ROOT)): sha256(p.read_bytes()).hexdigest() for p in files},
                  scopes=scopes)
    (OUT / 'receipt.json').write_text(json.dumps(result, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
