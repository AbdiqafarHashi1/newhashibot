"""Paired Personal Crypto lineup replay using production ranking and frozen account model."""
import argparse
from collections import Counter, defaultdict
import csv
import gzip
import hashlib
import io
import json
from pathlib import Path
import subprocess
import zipfile

from commercial_d import OUT as LIMITS_DIR, ROOT, DiagnosticAccount, load
from commercial_e import load_broader, statistics
from prepare_crypto_validation import aggregate

DAY = 86_400_000
WIDTH = {'5m': 300_000, '15m': 900_000}
OUT = ROOT / 'docs/research/personal-crypto-selection-20261205'


def load_m5(directory, data):
    digests = {}
    for symbol in ('BTCUSDT', 'ETHUSDT'):
        path = directory / f'{symbol}-5m-2026-11.zip'
        raw = path.read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        expected = Path(str(path) + '.CHECKSUM').read_text().split()[0]
        if digest != expected:
            raise ValueError(f'SOURCE_HASH_CHANGED: {path.name}')
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            with archive.open(path.with_suffix('.csv').name) as stream:
                rows = [
                    {'t': int(r['open_time']), **{
                        k: float(r[name]) for k, name in [('o', 'open'), ('h', 'high'), ('l', 'low'), ('c', 'close')]
                    }}
                    for r in csv.DictReader(io.TextIOWrapper(stream))
                    if data['start'] <= int(r['open_time']) < data['end']
                ]
        if [r['t'] for r in rows] != list(range(data['start'], data['end'], WIDTH['5m'])):
            raise ValueError(f'NATIVE_5M_GAP: {symbol}')
        data['prices'][symbol] = {'timeframe': '5m', 'rows': rows}
        digests[path.name] = digest
    return digests


def source_offers(data, saved):
    quarters = {
        symbol: frames['15m'] if '15m' in frames else aggregate(frames['5m'], '5m', '15m')
        for symbol, frames in data['frames'].items()
        if symbol in data['prices']
    }
    inputs = {
        'start': data['start'], 'end': data['end'], 'prices': data['prices'], 'quarters': quarters,
        'saved': [s for s in saved if data['start'] <= s['at'] < data['end'] and s['symbol'] in data['prices']],
    }
    result = subprocess.run(
        ['node', '--import', 'tsx', 'scripts/research/mission1/personal-crypto-lineup-offers.ts'],
        input=json.dumps(inputs).encode(), stdout=subprocess.PIPE, check=True, cwd=ROOT,
    )
    return json.loads(result.stdout)


def replay(data, offers):
    start, end = data['start'], data['end']
    limits = json.loads((LIMITS_DIR / 'protocol.json').read_text())['production_limits']['STANDARD']
    accounts = {
        (name, stress): DiagnosticAccount(
            name, {s['strategy_id'] for s in selected}, 5000, 0, 10, stress, data['specs'], start, end,
            limits=limits, production='STANDARD', profile='PRODUCTION_POLICY_STANDARD', timing='NEXT_OPEN',
        )
        for name, selected in offers.items() for stress in (False, True)
    }
    opens, closes, funding = (defaultdict(dict), defaultdict(dict), defaultdict(lambda: defaultdict(list)))
    due = {name: defaultdict(list) for name in offers}
    for symbol, series in data['prices'].items():
        for bar in series['rows']:
            at = bar['t']
            opens[at][symbol] = bar
            closes[at + WIDTH[series['timeframe']]][symbol] = bar
    for symbol, events in data['funding'].items():
        for event in events:
            funding[int(event['fundingTime'])][symbol].append(event)
    for name, selected in offers.items():
        for signal in selected:
            due[name][signal['at']].append(signal)

    marks = {}
    for at in sorted(set(opens) | set(closes) | set(funding)):
        if not start <= at <= end:
            continue
        marks.update({s: b['c'] for s, b in closes[at].items()})
        for account in accounts.values():
            account.step(at, closes[at], {}, [], funding[at], marks)
        marks.update({s: b['o'] for s, b in opens[at].items()})
        for (name, _), account in accounts.items():
            account.step(at, {}, opens[at], due[name].get(at, []), {}, marks)

    results = {}
    receipts = {}
    totals = {key: account.finish(marks) for key, account in accounts.items()}
    for (name, stress), account in accounts.items():
        snapshot = totals[(name, stress)]
        trades = account.decisions
        base_name = {'swings': 'primary', 'aggressive': 'swings', 'turbo': 'swings'}.get(name)
        keys = lambda rows: {(d['strategy_id'], d['symbol'], d['opened']) for d in rows}
        control = keys(accounts[(base_name, stress)].decisions) if base_name else None
        entries = keys(trades)
        ids = Counter(d['strategy_id'] for d in trades)
        natural = [d for d in trades if d['reason'] != 'TERMINAL_CLOSE']
        component = {
            sid: {'count': ids[sid], 'natural': sum(d['strategy_id'] == sid for d in natural),
                  'net_cash': round(sum(d['net'] for d in trades if d['strategy_id'] == sid), 2)}
            for sid in sorted(ids)
        }
        key = f'{name}:{"stress" if stress else "base"}'
        results[key] = {
            'ranked_offers': len(offers[name]), 'entered': len(trades), 'natural_closes': len(natural),
            'active_dates': len({d['opened'] // DAY for d in trades}),
            'new_entry_keys_vs_control': len(entries - control) if control is not None else None,
            'displaced_control_entry_keys': len(control - entries) if control is not None else None,
            'return_pct': round(snapshot['return_pct'], 4), 'close_sampled_dd_pct': round(snapshot['close_sampled_drawdown_pct'], 4),
            'profit_factor': snapshot['profit_factor'], 'components': component,
            'blocked': snapshot['blocked'], 'longest_inactive_days': statistics(snapshot | {
                'decisions': trades, 'exit_fills': account.fills,
            }, start, end)['longest_inactive_days'],
        }
        receipts[key] = [{field: d[field] for field in (
            'strategy_id', 'symbol', 'opened', 'closed', 'net', 'risk_money', 'reason',
        )} for d in trades]
    return results, receipts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archives', type=Path)
    parser.add_argument('--output', type=Path, default=OUT)
    args = parser.parse_args()
    summaries, ledgers = {}, {}
    for scope in ('HISTORY', 'NOVEMBER'):
        data, saved, source_hash = (load_broader if scope == 'NOVEMBER' else load)(scope)
        digests = load_m5(args.archives, data) if scope == 'NOVEMBER' else {}
        offers = source_offers(data, saved)
        summary, ledger = replay(data, offers['selected'])
        summaries[scope] = {
            'start': data['start'], 'end_exclusive': data['end'], 'symbols': sorted(data['prices']),
            'normalized_input_sha256': source_hash, 'native_m5_hashes': digests, 'raw_offers': offers['rawCounts'],
            'lineups': summary,
        }
        ledgers[scope] = ledger
    sources = [Path(__file__), Path(__file__).with_name('personal-crypto-lineup-offers.ts'),
               ROOT / 'supabase/functions/_shared/conditional-signal-runtime.ts',
               ROOT / 'scripts/research/gold-turbo/crypto_personal_screen.py']
    payload = {
        'schema': 'personal-crypto-lineup-screen/v1',
        'engine_sha256': {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sources},
        'scopes': summaries,
    }
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / 'summary.json').write_text(json.dumps(payload, indent=2, allow_nan=False) + '\n')
    (args.output / 'entries.json.gz').write_bytes(gzip.compress(
        json.dumps(ledgers, separators=(',', ':'), allow_nan=False).encode(), mtime=0,
    ))


if __name__ == '__main__':
    main()
