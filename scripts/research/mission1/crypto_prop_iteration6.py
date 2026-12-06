"""Research-only revised E/G signals and challenge Harvest Mode."""
from bisect import bisect_right
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path

from crypto_prop_idea import CAPITAL, D as DAY, H, Q, ema, run
from crypto_prop_iteration3 import ROOT, prepare_universe
from crypto_prop_iteration4 import E, G, capitulation, hourly_bars, momentum
from crypto_prop_iteration5 import RoutedAccount
from commercial_d import load

OUT = ROOT / 'docs/research/crypto-prop-iteration6-20261205'
LINEUPS = {'EG_HARVEST': (E, G)}


def ema_cross_counts(hourly):
    closes = [b['c'] for b in hourly]
    prefix = [0]
    past_side = 0
    for close, avg in zip(closes, ema(closes, 100)):
        side = (close > avg) - (close < avg)
        crossed = bool(past_side and side and past_side != side)
        prefix.append(prefix[-1] + crossed)
        if side:
            past_side = side
    return {b['t'] + H: prefix[i+1] - prefix[i-47]
            for i, b in enumerate(hourly) if i >= 47}


class MacroTrend:
    def __init__(self, higher):
        self.times = [b['t'] + 4 * H for b in higher]
        if any(b - a != 4 * H for a, b in zip(self.times, self.times[1:])):
            raise ValueError('Gapped H4 macro input')
        self.closes = [b['c'] for b in higher]
        self.average = ema(self.closes, 50)

    def allows(self, at, side):
        i = bisect_right(self.times, at) - 1
        if i < 0 or at - self.times[i] >= 4 * H:
            return False
        level = self.average[i]
        aligned = side * (self.closes[i] - level) > 0
        flat = i >= 24 and abs(level - self.average[i-24]) / level < .015
        return aligned or flat


def generate(symbol, data):
    frames = data['frames'][symbol]
    start, end = data['start'], data['end']
    hourly = hourly_bars(symbol, frames)
    crossings = ema_cross_counts(hourly)
    macro = MacroTrend(frames['4h'])
    reversal = [s for s in capitulation(symbol, frames['15m'], start, end)
                if macro.allows(s['at'], s['side'])]
    runner, trail = momentum(symbol, hourly, start, end,
                             lambda at: crossings.get(at, 4) <= 3)
    offers = [*reversal, *runner]
    return offers, trail, Counter(s['strategy_id'] for s in offers)


def hold_qualified(decision):
    elapsed = decision['closed'] - decision['opened']
    first_bar_uncertain = decision['reason'] in {'STOP_FIRST_OHLC', 'TARGET', 'GAP_STOP',
                                                 'GAP_LIQUIDATION_SCENARIO'}
    return elapsed >= Q and not (elapsed == Q and first_bar_uncertain)


class HarvestAccount(RoutedAccount):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.first_target_at = None
        self.first_target_pct = None
        self.target_entry_days = None
        self.harvest_attempts = {}
        self.final_active_days = None

    @property
    def harvesting(self):
        return self.phase != 'FUNDED' and self.first_target_at is not None and self.target_entry_days < 5

    @property
    def challenge_target(self):
        return CAPITAL * (1.082 if self.phase == 'PHASE_1' else 1.052)

    def trade_risk_dollars(self, equity):
        inherited = super().trade_risk_dollars(equity)
        return min(.0015 * CAPITAL, inherited) if self.harvesting else inherited

    def eligible_days(self, at, opening):
        days = self.entry_days.difference(self.harvest_attempts)
        for decision in self.decisions:
            if (self.first_target_at is not None and decision['opened'] > self.first_target_at
                    and hold_qualified(decision)):
                days.add(decision['opened'] // DAY)
        for symbol, position in self.positions.items():
            if (symbol in opening and self.first_target_at is not None
                    and position['opened'] > self.first_target_at and at - position['opened'] >= Q):
                days.add(position['opened'] // DAY)
        return days

    def handle_target(self, at, opening, marks):
        if self.phase == 'FUNDED':
            return super().handle_target(at, opening, marks)
        if not set(self.positions) <= set(opening):
            return

        if self.first_target_at is None:
            if self.equity_after_close(marks) < self.challenge_target:
                return
            self.flatten(marks, at, 'CHALLENGE_EQUITY_TARGET')
            self.first_target_at = at
            self.first_target_pct = 100 * (self.balance / CAPITAL - 1)
            self.target_entry_days = len(self.entry_days)

        days = self.eligible_days(at, opening)
        if len(days) >= 5:
            self.flatten(marks, at, 'CHALLENGE_FIVE_DAY_LOCK')
            self.challenge_at = self.cycle.target_at = at
            self.cycle.booked_pct = 100 * (self.balance / CAPITAL - 1)
            self.final_active_days = len(days)

    def entry_allowed(self, signal, at):
        if not self.harvesting:
            return True
        day = at // DAY
        return (at > self.first_target_at and day not in self.entry_days
                and day not in self.harvest_attempts
                and len(self.eligible_days(at, {})) + len(self.positions) < 5)

    def after_entry(self, signal, at, marks):
        if self.harvesting:
            position = self.positions[signal['symbol']]
            self.harvest_attempts[at // DAY] = dict(
                at=at, strategy=signal['strategy_id'], symbol=signal['symbol'],
                modeled_risk=position['initial_risk'])

    def research_details(self):
        report = super().research_details()
        if self.phase == 'FUNDED':
            return report
        closed_by_open = {d['opened']: d for d in self.decisions if d['opened'] // DAY in self.harvest_attempts
                          and d['opened'] == self.harvest_attempts[d['opened'] // DAY]['at']}
        attempts = []
        for order in self.harvest_attempts.values():
            d = closed_by_open.get(order['at'])
            supported = d is not None and hold_qualified(d)
            # The terminal snapshot closes residual positions; record its actual elapsed hold and reason.
            attempts.append(dict(order, closed_at=d['closed'] if d else None, qualified=supported,
                                 close_reason=d['reason'] if d else None, net=d['net'] if d else None))
        report.update(
            phase_target_at=self.first_target_at,
            days_to_phase_goal=(self.first_target_at - self.start) / DAY if self.first_target_at is not None else None,
            first_equity_target_at=self.first_target_at,
            first_equity_target_return_pct=self.first_target_pct,
            active_days_at_first_target=self.target_entry_days,
            final_lock_at=self.challenge_at,
            days_to_final_lock=(self.challenge_at - self.start) / DAY if self.challenge_at is not None else None,
            active_days_at_final_lock=self.final_active_days,
            final_lock_met_equity_target=(self.balance + 1e-7 >= self.challenge_target
                                          if self.challenge_at is not None else None),
            harvest_entered=self.harvesting,
            harvest_trades=attempts,
            harvest_days_credited=sum(order['qualified'] for order in attempts))
        return report


def main():
    prior = json.loads((OUT.parent / 'crypto-prop-iteration5-20261205/receipt.json').read_bytes())['scopes']
    scopes = {}
    for scope, previous in prior.items():
        data, _, digest = load(scope, symbols=None)
        if (digest, data['start'], data['end']) != (
                previous['input_sha256'], previous['start'], previous['end_exclusive']):
            raise ValueError('Iteration 5 inputs changed')
        symbols = prepare_universe(data, tuple(data['frames']))
        if list(symbols) != previous['symbols']:
            raise ValueError('Iteration 5 universe changed')
        result = run(data, generate, LINEUPS, HarvestAccount, (True,), symbols=symbols,
                     directional=True, payoff=True)
        scopes[scope] = dict(start=data['start'], end_exclusive=data['end'], input_sha256=digest,
                             symbols=symbols, **result)
    source = Path(__file__).resolve()
    files = [source, OUT / 'PROTOCOL.md', ROOT / 'scripts/research/gold-turbo/crypto_personal_screen.py',
             ROOT / 'scripts/research/gold-turbo/prepare_crypto_validation.py']
    files.extend(source.with_name(name) for name in (
        'crypto_prop_idea.py', 'crypto_prop_iteration5.py', 'crypto_prop_iteration4.py',
        'crypto_prop_iteration3.py', 'commercial_d.py'))
    receipt = dict(schema='crypto-prop-iteration6/v1',
                   sha256={str(p.relative_to(ROOT)): sha256(p.read_bytes()).hexdigest() for p in files},
                   scopes=scopes)
    (OUT / 'receipt.json').write_text(json.dumps(receipt, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
