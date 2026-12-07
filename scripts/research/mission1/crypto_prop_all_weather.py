"""Versioned E/G/H signal and account policy shared by replay and paper execution."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
from statistics import mean, pstdev

from crypto_prop_idea import CAPITAL, H, atr, rsi, run
from crypto_prop_iteration3 import ROOT, REQUESTED, prepare_universe
from crypto_prop_iteration4 import hourly_bars, make_signal
from crypto_prop_iteration5 import RegimeRouter
from crypto_prop_iteration6 import E, G, HarvestAccount, ema_cross_counts, generate as generate_eg
from commercial_d import load

RANGE = 'H_RANGE_BOUNCE'
LINEUPS = {'EGH': (E, G, RANGE)}
OUT = ROOT / 'docs/research/crypto-prop-all-weather-20261205'


def range_bounces(symbol, hourly, higher, start, end):
    strength, volatility = rsi(hourly), atr(hourly, 14)
    crossings = ema_cross_counts(hourly)
    times, macro = RegimeRouter.closed_series(higher, 4 * H)
    bands = [None] * len(hourly)
    for i in range(19, len(hourly)):
        closes = [b['c'] for b in hourly[i-19:i+1]]
        mid, width = mean(closes), 2.2 * pstdev(closes)
        bands[i] = (mid-width, mid, mid+width)
    for i in range(20, len(hourly)):
        old, bar = hourly[i-1:i+1]
        at = bar['t'] + H
        if not start <= at < end or crossings.get(at, 0) <= 3 or not volatility[i]:
            continue
        prior_adx = RegimeRouter.known_adx(at - H, times, macro, 4 * H)
        current_adx = RegimeRouter.known_adx(at, times, macro, 4 * H)
        if prior_adx is None or current_adx is None or max(prior_adx, current_adx) >= 20:
            continue
        prev_low, _, prev_high = bands[i-1]
        low, mid, high = bands[i]
        if strength[i-1] is None or not low < bar['c'] < high:
            continue
        long = old['l'] <= prev_low and strength[i-1] < 30 and bar['c'] > bar['o']
        short = old['h'] >= prev_high and strength[i-1] > 70 and bar['c'] < bar['o']
        if long:
            yield make_signal(symbol, RANGE, at, 1, bar['c'], bar['l']-1.2*volatility[i], 1.8, midline=mid)
        elif short:
            yield make_signal(symbol, RANGE, at, -1, bar['c'], bar['h']+1.2*volatility[i], 1.8, midline=mid)


def generate(symbol, data):
    offers, trail, counts = generate_eg(symbol, data)
    if symbol in REQUESTED:
        frames = data['frames'][symbol]
        extra = list(range_bounces(symbol, hourly_bars(symbol, frames), frames['4h'], data['start'], data['end']))
        offers.extend(extra)
        counts[RANGE] = len(extra)
    return offers, trail, counts


class AllWeatherAccount(HarvestAccount):
    def funded_target_reference(self):
        return max(self.cycle.reference, CAPITAL)

    def armed_floor_reference(self):
        return self.funded_target_reference()

    def signal_risk_dollars(self, signal, equity):
        inherited = super().signal_risk_dollars(signal, equity)
        if signal['strategy_id'] != RANGE:
            return inherited
        return min(inherited, CAPITAL * (.005 if equity < CAPITAL else .01))

    def prepare_entry(self, signal, opening, at):
        prepared = super().prepare_entry(signal, opening, at)
        if prepared is None or signal['strategy_id'] != RANGE or signal['symbol'] not in opening:
            return prepared
        side = signal['side']
        _, slip = self.entry_costs(signal)
        entry = self.entry_price(signal, opening[signal['symbol']]['o'], slip)
        target = min(prepared['target'], signal['midline']) if side == 1 else max(prepared['target'], signal['midline'])
        if side * (target-entry) <= 0:
            self.blocked['H_MIDLINE_ALREADY_REACHED'] += 1
            return None
        return dict(prepared, target=target, tp1=target)

    def research_details(self):
        details = super().research_details()
        details['entries_by_strategy'][RANGE] = sum(d['strategy_id'] == RANGE for d in self.decisions)
        if self.phase == 'FUNDED':
            details['payout_months'] = [
                dict(month=c['key'], target=round(max(c['reference'], CAPITAL)*1.052, 2),
                     target_at=c['target_at'], start_equity=c['reference'],
                     booked_at_lock=(c['reference']*(1+c['booked_pct']/100)
                                     if c['booked_pct'] is not None else None))
                for c in [*self.cycles, self.cycle.__dict__]]
        return details


def main():
    previous = json.loads((OUT.parent / 'crypto-prop-iteration6-20261205/receipt.json').read_bytes())['scopes']
    scopes = {}
    for scope, evidence in previous.items():
        data, _, digest = load(scope, symbols=None)
        if (digest, data['start'], data['end']) != (evidence['input_sha256'], evidence['start'], evidence['end_exclusive']):
            raise ValueError('Iteration 6 inputs changed')
        symbols = prepare_universe(data, tuple(data['frames']))
        if list(symbols) != evidence['symbols']:
            raise ValueError('Iteration 6 universe changed')
        result = run(data, generate, LINEUPS, AllWeatherAccount, (True,), symbols=symbols, directional=True, payoff=True)
        scopes[scope] = dict(start=data['start'], end_exclusive=data['end'], input_sha256=digest, symbols=symbols, **result)
    source = Path(__file__).resolve()
    files = [source, OUT/'PROTOCOL.md', ROOT/'scripts/research/gold-turbo/crypto_personal_screen.py',
             ROOT/'scripts/research/gold-turbo/prepare_crypto_validation.py']
    files.extend(source.with_name(name) for name in (
        'crypto_prop_idea.py', 'crypto_prop_iteration4.py', 'crypto_prop_iteration5.py',
        'crypto_prop_iteration6.py', 'crypto_prop_iteration3.py', 'commercial_d.py'))
    result = dict(schema='crypto-prop-all-weather/v1', dry_run=True, scopes=scopes,
                  sha256={str(p.relative_to(ROOT)): sha256(p.read_bytes()).hexdigest() for p in files})
    (OUT/'receipt.json').write_text(json.dumps(result, indent=2, allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
