"""Compare one causal exit on unchanged swing signals against saved control receipts."""
from collections import Counter, defaultdict
import argparse
import gzip
import hashlib
import json
import math
from statistics import mean, median

from qualification_b_screen import reject_holdout

from commercial_d import (
    CONT, PRIMARY, ROOT, OUT as PRIOR_OUT, DiagnosticAccount, fee_outcomes, load, month,
)

OUT = ROOT / 'docs/research/mission1-commercial-e-20261203'
DAY = 86_400_000


class StagnationAccount(DiagnosticAccount):
    def process_bar(self, symbol, bar, at):
        super().process_bar(symbol, bar, at)
        position = self.positions.get(symbol)
        if position is None or position['opened'] > bar['t']:
            return
        price_risk = abs(position['entry'] - position['initial_stop'])
        if (
            2 * (at - position['opened']) >= position['maximum_hold_ms']
            and position['mfe'] < 0.5 * price_risk
            and position['side'] * (bar['c'] - position['entry']) <= 0
        ):
            self.exit(symbol, bar['c'], at, 'STAGNATION_AFTER_HALF_HOLD')


class BreakevenAccount(DiagnosticAccount):
    def process_bar(self, symbol, bar, at):
        super().process_bar(symbol, bar, at)
        position = self.positions.get(symbol)
        if position is None or position['opened'] > bar['t']:
            return
        price_risk = abs(position['entry'] - position['initial_stop'])
        if position['stop'] == position['initial_stop'] and position['mfe'] >= price_risk:
            position['stop'] = position['entry']
            self.events['BREAKEVEN_ARMED_ON_CLOSED_BAR'] += 1


def statistics(case, start, end):
    decisions = case['decisions']
    fills = defaultdict(list)
    for fill in case['exit_fills']:
        fills[fill['position_id']].append(fill)
    days = (end - start) // DAY
    active = sorted({d['opened'] // DAY for d in decisions})
    boundaries = [start // DAY - 1, *active, end // DAY]
    net_r = [d['net'] / d['risk_money'] for d in decisions]
    mfe = [
        d['maximum_favorable_price_move'] / abs(d['entry'] - d['initial_stop'])
        for d in decisions
    ]
    mae = [
        -d['maximum_adverse_price_move'] / abs(d['entry'] - d['initial_stop'])
        for d in decisions
    ]
    return {
        'trades': len(decisions),
        'trades_per_day': len(decisions) / days,
        'trades_per_week': 7 * len(decisions) / days,
        'inactive_days': days - len(active),
        'longest_inactive_days': max(b - a - 1 for a, b in zip(boundaries, boundaries[1:])),
        'median_mfe_price_r': median(mfe) if mfe else None,
        'median_mae_price_r': median(mae) if mae else None,
        'losses_with_mfe_at_least_1r': sum(r < 0 and f >= 1 for r, f in zip(net_r, mfe)),
        'expectancy_net_r': mean(net_r) if net_r else None,
        'maximum_hold_minutes': max((d['holding_minutes'] for d in decisions), default=None),
        'exits': Counter(d['reason'] for d in decisions),
        'side': {
            name: {
                'trades': sum(fills[d['position_id']][0]['side'] == side for d in decisions),
                'net_cash': sum(d['net'] for d in decisions if fills[d['position_id']][0]['side'] == side),
            } for name, side in [('LONG', 1), ('SHORT', -1)]
        },
    }


def load_broader(scope):
    data, signals, source_hash = load(scope)
    if scope != 'NOVEMBER':
        return data, signals, source_hash
    raw = (ROOT / '.tmp/personal-crypto-input.json').read_bytes()
    data = json.loads(raw)
    embargo = ROOT / 'docs/research/mission1-20261202/qualification-b-protocol.json'
    reject_holdout(data['start'], data['end'], json.loads(embargo.read_bytes()))
    sources = [
        ROOT / 'docs/research/personal-edge-20261127/fresh-crypto-signals.json.gz',
        ROOT / 'docs/research/mission1-20261202/crypto-candidate-signals.json.gz',
    ]
    signals = [
        signal for source in sources
        for signal in json.loads(gzip.decompress(source.read_bytes()))['signals']
        if signal['strategy_id'] in [PRIMARY, CONT]
    ]
    return data, signals, hashlib.sha256(raw).hexdigest()


def net_reward_ratio(signal, bar, stress):
    if bar is None:
        return -math.inf
    slip = .001 if stress else .0003
    fee = .0005
    side = signal['side']
    entry = bar['o'] * (1 + side * slip)
    stop = signal['stop'] * (1 - side * slip)
    target = signal['target'] * (1 - side * slip)
    unit_risk = side * (entry - stop) + (entry + stop) * fee
    net_reward = side * (target - entry) - (entry + target) * fee
    return net_reward / unit_risk if unit_risk > 0 else -math.inf


def compare(account_type, stem):
    protocol = json.loads((OUT / 'protocol.json').read_bytes())
    old_path = PRIOR_OUT / 'risk-receipts.json.gz'
    old = json.loads(gzip.decompress(old_path.read_bytes()))['cases']
    if stem == 'ranking':
        old_path = OUT / 'coverage-receipts.json.gz'
        prior_cases = json.loads(gzip.decompress(old_path.read_bytes()))['cases']
        old = {k: dict(v, summary=v['variant']) for k, v in prior_cases.items()}
    limits = json.loads((PRIOR_OUT / 'protocol.json').read_bytes())['production_limits']
    output = {}
    for scope in protocol['development_scopes']:
        if stem in ('coverage', 'ranking') and scope != 'NOVEMBER':
            continue
        loader = load_broader if stem in ('coverage', 'ranking') else load
        data, signals, source_hash = loader(scope)
        profiles = protocol['profile'] if stem != 'capital' else ['SMART_GROWTH']
        capitals = [protocol['capital']] if stem != 'capital' else [250, 2000, 10000]
        start, end = data['start'], data['end']
        accounts = [
            account_type(
                'SWING', [PRIMARY, CONT], capital, 0, protocol['leverage'],
                stress, data['specs'], start, end, limits=limits[profile],
                production=profile, profile=f'PRODUCTION_POLICY_{profile}', timing='NEXT_OPEN',
            )
            for capital in capitals for profile in profiles for stress in protocol['stress']
        ]
        opening, ending, due = (defaultdict(dict), defaultdict(dict), defaultdict(list))
        funding = defaultdict(lambda: defaultdict(list))
        for symbol, prices in data['prices'].items():
            width = {'5m': 300_000, '15m': 900_000}[prices['timeframe']]
            for bar in prices['rows']:
                opening[bar['t']][symbol] = bar
                ending[bar['t'] + width][symbol] = bar
        for symbol, events in data['funding'].items():
            for event in events:
                funding[int(event['fundingTime'])][symbol].append(event)
        confirmation_rejections = Counter()
        for signal in signals:
            signal_at = signal['at']
            if not start <= signal_at < end:
                continue
            if stem != 'confirmation':
                due[signal_at].append(signal)
                continue
            bar = opening[signal_at].get(signal['symbol'])
            next_open = signal_at + 900_000
            if bar is None or next_open >= end:
                confirmation_rejections['MISSING_FOLLOW_THROUGH_BAR'] += 1
                continue
            direction = signal['side']
            stop_hit = bar['l'] <= signal['stop'] if direction == 1 else bar['h'] >= signal['stop']
            target_hit = bar['h'] >= signal['target'] if direction == 1 else bar['l'] <= signal['target']
            move = direction * (bar['c'] - signal['reference'])
            price_risk = abs(signal['reference'] - signal['stop'])
            if stop_hit or target_hit or not 0 < move <= .25 * price_risk:
                confirmation_rejections['FOLLOW_THROUGH_RULE'] += 1
                continue
            due[next_open].append(dict(
                signal, maximum_hold_ms=signal['maximum_hold_ms'] - 900_000,
            ))

        marks, current_month = {}, month(start)
        for at in sorted(set(opening) | set(ending) | set(funding)):
            if not start <= at <= end:
                continue
            marks.update({s: b['c'] for s, b in ending[at].items()})
            for account in accounts:
                account.step(at, ending[at], {}, [], funding[at], marks)
            if month(at) != current_month:
                for account in accounts:
                    account.months.append(dict(month=current_month, equity=account.equity(marks)))
                current_month = month(at)
            marks.update({s: b['o'] for s, b in opening[at].items()})
            ordered = sorted(due[at], key=lambda s: (
                -abs(s['target'] - s['reference']) / abs(s['reference'] - s['stop']),
                s['strategy_id'], s['symbol'],
            ))
            for account in accounts:
                ranked = ordered
                if stem == 'ranking' and len(ordered) > 1:
                    ranked = sorted(ordered, key=lambda s: (
                        -net_reward_ratio(s, opening[at].get(s['symbol']), account.stress),
                        s['strategy_id'], s['symbol'],
                    ))
                account.step(at, {}, opening[at], ranked, {}, marks)

        for account in accounts:
            key = f'{scope}:SWING:{account.initial}:{account.profile}:0:{account.leverage}:{account.stress}'
            control = old.get(key)
            summary = account.finish(marks)
            summary['decisions_per_calendar_day'] = len(account.decisions) * DAY / (end - start)
            if not account.months or account.months[-1]['month'] != month(end - 1):
                account.months.append(dict(month=month(end - 1), equity=account.balance))
            account.months[-1]['equity'] = account.balance
            prior_eq = account.initial
            for row in account.months:
                row['return_pct'] = 100 * (row['equity'] / prior_eq - 1)
                prior_eq = row['equity']
            assert math.isclose(account.initial * math.prod(
                1 + row['return_pct'] / 100 for row in account.months
            ), account.balance, abs_tol=1e-6)
            summary['months'] = account.months
            summary['fees'] = fee_outcomes(
                account.balance - account.initial, (end - start) / DAY, len(account.months)
            )
            variant = dict(summary=summary, decisions=account.decisions, exit_fills=account.fills)
            output[key] = dict(
                control=control['summary'] if control else None,
                control_diagnostics=statistics(control, start, end) if control else None,
                variant=summary, variant_diagnostics=statistics(variant, start, end),
                decisions=account.decisions, exit_fills=account.fills,
                input_sha256=source_hash, period_ms=[start, end],
                confirmation_rejections=confirmation_rejections,
            )
    raw = dict(
        protocol=protocol, cases=output,
        control_receipts_sha256=hashlib.sha256(old_path.read_bytes()).hexdigest(),
    )
    (OUT / f'{stem}-receipts.json.gz').write_bytes(gzip.compress(
        json.dumps(raw, separators=(',', ':'), allow_nan=False).encode(), mtime=0
    ))
    for result in output.values():
        del result['decisions'], result['exit_fills']
    (OUT / f'{stem}-summary.json').write_text(json.dumps(raw, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('variant', choices=['stagnation', 'breakeven', 'coverage', 'capital', 'ranking', 'confirmation'])
    variant = parser.parse_args().variant
    if variant == 'stagnation':
        compare(StagnationAccount, 'exit')
    elif variant == 'breakeven':
        compare(BreakevenAccount, 'breakeven')
    else:
        compare(DiagnosticAccount, variant)
