"""90-day evidence and bounded position-sizing sensitivity for the fixed pullback."""
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path

from personal_crypto_two_slots import ConcurrentAccount, PRIMARY, ROOT, SYMBOLS, Q, load, month, source_offers, summarize
from crypto_prop_idea import D

OUT = ROOT / 'docs/research/personal-crypto-30pct-20261207'
SIZING = ((2, 0), (2, 2), (3, 0), (4, 0), (5, 0), (3, 1.5), (4, 2))


class SizedAccount(ConcurrentAccount):
    def __init__(self, primary, extra, slip, data):
        super().__init__(f'{primary}+{extra}', 2 if extra else 1, extra, slip, data)
        self.first_risk = primary
        self.limits['correlated_open_risk_pct'] = primary + extra


def run_scope(scope):
    data, saved, digest = load(scope)
    start, end = data['start'], data['end']
    first_ninety = start + 90 * D
    ordered = defaultdict(list)
    for offer in source_offers(data, saved)['selected']['swings']:
        if offer['strategy_id'] == PRIMARY:
            ordered[offer['at']].append(offer)
    accounts = {(primary, extra, slip): SizedAccount(primary, extra, slip / 10_000, data)
                for primary, extra in SIZING for slip in (10, 20)}
    opens, closes, funding = defaultdict(dict), defaultdict(dict), defaultdict(lambda: defaultdict(list))
    for symbol in SYMBOLS:
        for b in data['frames'][symbol]['15m']:
            if start <= b['t'] < end:
                opens[b['t']][symbol] = b
                closes[b['t'] + Q][symbol] = b
        for item in data['funding'][symbol]:
            funding[int(item['fundingTime'])][symbol].append(item)

    marks, months = {}, defaultdict(dict)
    equity_at_90, first_double = {}, {}
    current = month(start)
    for at in sorted(set(opens) | set(closes) | set(funding)):
        if not start <= at <= end:
            continue
        marks.update({s: b['c'] for s, b in closes[at].items()})
        upcoming = month(at)
        for key, a in accounts.items():
            a.step(at, closes[at], {}, [], funding[at], marks)
            equity = a.equity(marks)
            if upcoming != current:
                months[key][current] = equity
            if at == first_ninety:
                equity_at_90[key] = equity
            if equity >= 2 * a.initial:
                first_double.setdefault(key, at)
        current = upcoming
        if at == end:
            break
        marks.update({s: b['o'] for s, b in opens[at].items()})
        for s in sorted(ordered.get(at, ()), key=lambda x: x['symbol']):
            for a in accounts.values():
                a.admit(at, opens[at], s, marks)

    results = {}
    for key, a in accounts.items():
        c = summarize(a, marks, months[key])
        c.pop('trades')
        c.update(
            geometric_monthly_pct=100 * ((a.balance / a.initial) ** (1 / 3) - 1) if scope == 'HISTORY' else None,
            ninety_day_return_pct=100 * (equity_at_90[key] / a.initial - 1) if key in equity_at_90 else None,
            doubled_at=first_double.get(key), peak_lock=a.total_lock, peak_positions=a.peak_positions,
            maximum_admitted_risk_pct=a.peak_admission_risk,
        )
        results[':'.join(map(str, key))] = c
    return {'source_sha256': digest, 'days': (end - start) / D, 'cases': results}


def main():
    results = {scope: run_scope(scope) for scope in ('HISTORY', 'NOVEMBER')}
    previous = json.loads((OUT.parent / 'personal-crypto-two-slots-20261207/receipt.json').read_bytes())
    for scope, detail in results.items():
        for extra, old in ((0, 'PULLBACK_1'), (2, 'PULLBACK_2_FULL')):
            for cost in (10, 20):
                a = detail['cases'][f'2:{extra}:{cost}']
                b = previous['scopes'][scope]['cases'][f'{old}:{cost}']
                assert (a['entries'], a['net_pct'], a['months']) == (b['entries'], b['net_pct'], b['months'])
    receipt = {'scopes': results, 'protocol_sha256': sha256((OUT / 'PROTOCOL.md').read_bytes()).hexdigest(),
               'script_sha256': sha256(Path(__file__).read_bytes()).hexdigest()}
    (OUT / 'receipt.json').write_text(json.dumps(receipt, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
