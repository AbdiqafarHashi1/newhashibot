"""Full checkpoint exit vs saved 1.2D subscriber sensitivity, no transport."""
import argparse
from bisect import bisect_left
from collections import Counter, defaultdict
import gzip
import json

from commercial_d import DiagnosticAccount, OUT as PRIOR_OUT, fee_outcomes
from commercial_d_vip import source
from commercial_e import OUT, DAY, statistics


def compare(five_minute=False):
    old = json.loads(gzip.decompress((PRIOR_OUT / 'vip-receipts.json.gz').read_bytes()))['cases']
    protocols = json.loads((OUT / 'protocol.json').read_bytes())
    protocol = protocols['vip_five_minute_sensitivity' if five_minute else 'vip_hypothesis']
    output = {}
    for scope in (['NOVEMBER'] if five_minute else ['HISTORY', 'NOVEMBER']):
        data, signals = source(scope)
        if five_minute:
            symbols = {s for s, p in data['prices'].items() if p['timeframe'] == '5m'}
            signals = [s for s in signals if s['symbol'] in symbols]
            data['prices'] = {s: p for s, p in data['prices'].items() if s in symbols}
            data['funding'] = {s: p for s, p in data['funding'].items() if s in symbols}
        start, end = data['start'], data['end']
        ids = sorted({s['strategy_id'] for s in signals})
        lineup = ids[0] if scope == 'HISTORY' else 'VIP_FOUR_SOURCE_COMBINATION'
        if five_minute:
            lineup = 'VIP_NATIVE_5MIN_ONLY'
        cases = {
            (delay, stress): DiagnosticAccount(
                lineup, ids, protocol['capital'], 1, 10, stress, data['specs'], start, end,
                limits=dict(max_positions=3, correlated_open_risk_pct=3, daily_loss_pct=4,
                            peak_loss_pct=18, entry_margin_pct=30),
                profile='SUBSCRIBER_1PCT', timing=f'DELAY_{delay}',
            )
            for delay in protocol['delay_minutes'] for stress in (False, True)
        }
        opening, ending = defaultdict(dict), defaultdict(dict)
        funding, due = defaultdict(lambda: defaultdict(list)), defaultdict(list)
        time_index, missed, missing_fine_open = {}, Counter(), Counter()
        for symbol, prices in data['prices'].items():
            width = {'5m': 300_000, '15m': 900_000}[prices['timeframe']]
            time_index[symbol] = [bar['t'] for bar in prices['rows']]
            for bar in prices['rows']:
                opening[bar['t']][symbol] = bar
                ending[bar['t'] + width][symbol] = bar
        for symbol, rows in data['funding'].items():
            for event in rows:
                funding[int(event['fundingTime'])][symbol].append(event)

        for original in signals:
            signal = original.copy()
            symbol, side, at = signal['symbol'], signal['side'], signal['at']
            ref = signal['reference']
            target_r = min(1.5, side * (signal['target'] - ref) / abs(ref - signal['stop']))
            if five_minute:
                signal['tp1'] = ref + side * 1.5 * abs(ref - signal['stop'])
                signal['partial_fraction'] = .5
            else:
                signal['target'] = signal['tp1'] = ref + side * target_r * abs(ref - signal['stop'])
                signal['partial_fraction'] = 0
            if symbol not in opening.get(at + 300_000, {}):
                missing_fine_open[symbol] += 1
            times = time_index[symbol]
            bars = data['prices'][symbol]['rows']
            for delay in protocol['delay_minutes']:
                entry_at = at + delay * 60_000
                if entry_at >= end:
                    continue
                prior = bars[bisect_left(times, at):bisect_left(times, entry_at)]
                # Keep the control's delayed-entry exclusion even when its displayed 1.5R
                # checkpoint differs from the new capped final target.
                checkpoint = ref + side * 1.5 * abs(ref - signal['stop'])
                if any(
                    bar['l'] <= signal['stop'] or bar['h'] >= checkpoint if side == 1
                    else bar['h'] >= signal['stop'] or bar['l'] <= checkpoint
                    for bar in prior
                ):
                    missed[delay] += 1
                    continue
                due[(entry_at, delay)].append((original, signal))

        marks = {}
        for at in sorted(set(opening) | set(ending) | set(funding)):
            if not start <= at <= end:
                continue
            marks.update({s: b['c'] for s, b in ending[at].items()})
            for account in cases.values():
                account.step(at, ending[at], {}, [], funding[at], marks)
            marks.update({s: b['o'] for s, b in opening[at].items()})
            for (delay, _), account in cases.items():
                # Price priority was based on original source geometry in 1.2D.
                candidates = [new for _, new in sorted(due[(at, delay)], key=lambda pair: (
                    -abs(pair[0]['target'] - pair[0]['reference']) /
                    abs(pair[0]['reference'] - pair[0]['stop']),
                    pair[0]['strategy_id'], pair[0]['symbol'],
                ))]
                account.step(at, {}, opening[at], candidates, {}, marks)

        for (delay, stress), account in cases.items():
            key = f'{scope}:{lineup}:{account.initial}:{delay}:{stress}'
            control = old.get(key)
            summary = account.finish(marks)
            summary['decisions_per_calendar_day'] = len(account.decisions) * DAY / (end - start)
            summary['fees'] = fee_outcomes(
                account.balance - account.initial, (end - start) / DAY, len(control['summary']['months']) if control else 1
            )
            variant = dict(summary=summary, decisions=account.decisions, exit_fills=account.fills)
            output[key] = dict(
                period_ms=[start, end], original_proposals=len(signals), missing_5m_open_by_symbol=dict(missing_fine_open),
                missed_before_delayed_entry=missed[delay], control=control['summary'] if control else None,
                control_diagnostics=statistics(control, start, end) if control else None,
                variant=summary, variant_diagnostics=statistics(variant, start, end),
                decisions=account.decisions, exit_fills=account.fills,
            )

    payload = dict(protocol=protocol, cases=output)
    stem = 'vip-native-delay' if five_minute else 'vip-recovery'
    (OUT / f'{stem}-receipts.json.gz').write_bytes(gzip.compress(
        json.dumps(payload, separators=(',', ':'), allow_nan=False).encode(), mtime=0
    ))
    for case in output.values():
        del case['decisions'], case['exit_fills']
    (OUT / f'{stem}-summary.json').write_text(json.dumps(payload, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--five-minute", action="store_true")
    compare(parser.parse_args().five_minute)
