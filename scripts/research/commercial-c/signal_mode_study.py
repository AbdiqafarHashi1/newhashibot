"""Score the frozen Signal Mode callbacks against pinned dealer quotes; no holdout argument exists."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
from math import isclose
from pathlib import Path
import subprocess

import pandas as pd

from market import Panel, aggregate, load_minutes
from paper import stats
from portfolio import select_events
from quotes import CACHE, HERE, OUT, SYMBOLS, atomic_json, checksum
from session_study import SCENARIOS, read_gz
from standalone_study import ordered_price
from study import compressed, fingerprint

REPORT = Path('docs/research/forex-vip-strategy-layer')
RULES = ('FX-IMBALANCE', 'FX-BALANCE', 'FX-OPEN-DRIVE', 'FX-H4-FAILURE')
BLOCKS = ('discovery', 'transfer')
SCOPES = ('fx', 'gold')


def scan_symbol(panel, symbol, temp, followup):
    bars = {}
    for tf, width in [('15m', 15), ('1h', 60), ('4h', 240)]:
        frame = aggregate(panel.quotes[symbol], width)
        bars[tf] = [[int(t) * 60_000, *row] for t, row in zip(frame.index,
                    frame[['bid', 'high', 'low', 'close', 'ticks', 'ask_low']].to_numpy().tolist())]
    path = temp / f'{symbol}-bars.json.gz'
    compressed(path, dict(symbol=symbol, start=panel.start*60_000, end=panel.end*60_000, bars=bars))
    result = temp / f'{symbol}-confirmations.json'
    subprocess.run(['node', str(HERE / 'signal_mode_scan.mjs'), str(path), str(result), 'hour' if followup else 'initial'], check=True)
    raw = json.loads(result.read_text())
    events = []
    for p in raw['events']:
        side = 1 if p['direction'] == 'LONG' else -1
        stop, target = p['targets']['sl'], p['targets']['tp1']
        risk = abs(p['entry'] - stop)
        events.append(dict(key=p['strategy'], identity=p['id'], at=p['at']//60_000, watch=p['watchAt']//60_000,
                           day=pd.Timestamp(p['at'], unit='ms', tz='UTC').tz_convert('Africa/Nairobi').date().isoformat(),
                           session=p['session'], symbol=symbol, side=side, entry=p['entry'], risk=risk, stop=stop,
                           target=(target-p['entry'])*side/risk, target_price=target,
                           zone=(p['zone_high']-p['zone_low'])/(2*risk), zone_low=p['zone_low'], zone_high=p['zone_high'],
                           deadline_ms=p['entry_deadline_ms'], hold=(p['exit_ms']-p['at'])//60_000, score=0))
    print(panel.period, symbol, len(events), 'reference plans', flush=True)
    return raw['counts'], events


class SignalPanel(Panel):
    def quote_per_usd(self, currency, at):
        if currency != 'USD' and not any(pair in self.quotes for pair in ('USD'+currency, currency+'USD')):
            return float('nan')
        return super().quote_per_usd(currency, at)


def price(phase, followup=False):
    manifest = OUT / 'data-manifest.json'
    records = {(r['symbol'], r['month']): r for r in json.loads(manifest.read_text())['inputs']}
    panel = SignalPanel(phase, symbols=[])
    temp = CACHE / 'signal-mode' / (phase + ('-hour' if followup else ''))
    temp.mkdir(parents=True, exist_ok=True)
    missing, pins, dealer = [], {}, {}
    for symbol in (s for s in SYMBOLS if s != 'XAGUSD' and not (followup and s == 'XAUUSD')):
        available = []
        for month in panel.months:
            r = records.get((symbol, month))
            if not r:
                missing.append(f'{symbol}-{month}')
                continue
            meta = CACHE / 'quotes' / f'{symbol}-{month}.json'
            archive = meta.parent / r['url'].rsplit('/', 1)[1]
            if not all(path.is_file() for path in (meta, meta.with_suffix('.npz'), archive)):
                missing.append(f'{symbol}-{month}')
                continue
            local = json.loads(meta.read_text())
            if any(local[k] != r[k] for k in ('symbol', 'month', 'rows_sha256', 'archive_sha256')) or checksum(archive) != r['archive_sha256']:
                raise ValueError(f'Dealer identity mismatch for {symbol} {month}')
            pins[f'{symbol}-{month}'] = r['archive_sha256']
            dealer[f'{symbol}-{month}'] = r
            available.append(month)
        if available:
            panel.quotes[symbol] = load_minutes(symbol, available)
    events, funnels = [], {}
    symbols = list(panel.quotes)
    with ThreadPoolExecutor(max_workers=2) as workers:
        for symbol, (counts, rows) in zip(symbols, workers.map(lambda s: scan_symbol(panel, s, temp, followup), symbols)):
            funnels[symbol] = counts
            events.extend(rows)
    if followup:
        prior = OUT/f'events-{phase}.json.gz'
        pins[str(prior)] = checksum(prior)
        for source in read_gz(prior)['events']:
            if source['key'] != '11f6f16a5602' or source['symbol'] not in symbols or source['at']+240 >= panel.end:
                continue
            entry, risk, side = source['entry'], source['risk'], source['side']
            events.append(dict(key='FX-H1-PULLBACK', identity='pullback-075:'+source['identity'], symbol=source['symbol'],
                at=source['at'], watch=source['watch'], day=source['day'], session=source['session'], side=side,
                entry=entry, stop=entry-side*risk, risk=risk, target=.75, target_price=entry+side*.75*risk, hold=240,
                zone=.35, zone_low=entry-.35*risk, zone_high=entry+.35*risk, score=0, deadline_ms=(source['at']+16)*60_000))
    # Restrict the ordered source reader to the months present for this symbol. A missing archive
    # never supplies a price, a conversion or a later resolving tick across the missing interval.
    for symbol in symbols:
        group = [e for e in events if e['symbol'] == symbol]
        original = panel.months
        try:
            panel.months = [m for m in original if f'{symbol}-{m}' in dealer]
            ordered_price(panel, group, dealer)
        finally:
            panel.months = original
    suffix = 'followup' if followup else 'paths'
    compressed(REPORT / f'{phase}-{suffix}.json.gz', dict(dates=panel.daily, sources=pins, unavailable=missing,
               manifest_sha256=checksum(manifest), protocol_sha256=checksum(REPORT/('FOLLOWUP.md' if followup else 'PROTOCOL.md')), funnels=funnels, events=events))


def summarize(events, dates):
    selected, rejected = select_events(events, ranking='identity')
    def metrics(key):
        outcomes = [e['outcomes'][key] for e in selected]
        settled = [e for e in selected if 'net_r' in e['outcomes'][key]]
        daily = Counter(e['day'] for e in settled)
        assert set(daily) <= set(dates)
        ordered = sorted(settled, key=lambda e: (e['outcomes'][key]['exit_time_bounds_ms'][0], e['identity']))
        streak = longest = 0
        for event in ordered:
            streak = streak+1 if event['outcomes'][key]['net_r'] < 0 else 0
            longest = max(streak, longest)
        return dict(**stats(outcomes), longest_losing_run=longest, fills_per_weekday=len(settled)/len(dates),
                    days_with_four=sum(n >= 4 for n in daily.values()), days_with_five=sum(n >= 5 for n in daily.values()))
    return dict(weekdays=len(dates), confirmations=len(events), selected=len(selected),
                holds=dict(Counter(r['reason'] for r in rejected)), scenarios={k: metrics(k) for k, _, _ in SCENARIOS},
                base_by_month={m: stats([e['outcomes']['5'] for e in selected if e['day'].startswith(m)]) for m in sorted({d[:7] for d in dates})},
                base_by_symbol={s: stats([e['outcomes']['5'] for e in selected if e['symbol'] == s]) for s in sorted({e['symbol'] for e in selected})},
                base_by_session={s: stats([e['outcomes']['5'] for e in selected if e['session'] == s]) for s in sorted({e['session'] for e in selected})})


def arm(e):
    return e['key'] + ('/gold' if e['symbol'] == 'XAUUSD' else '/fx')


def validate_events(rows, dates):
    assert len({e['identity'] for e in rows}) == len(rows)
    for e in rows:
        ref, risk, side, at = (e[k] for k in ('entry', 'risk', 'side', 'at'))
        assert e['day'] in dates and e['watch'] <= at and side in (-1, 1) and risk > 0
        assert isclose(e['stop'], ref-side*risk) and isclose(e['target_price'], ref+side*e['target']*risk)
        assert e['zone_low'] <= ref <= e['zone_high'] and at*60000 < e['deadline_ms'] <= (at+e['hold'])*60000
        for key, delay, stress in SCENARIOS:
            o = e['outcomes'][key]
            if 'net_r' not in o:
                assert o['state'] not in ('target', 'stop', 'time')
                continue
            lo, hi = o['exit_time_bounds_ms']
            assert o['first_quote_ms']//60000 == at+delay and o['first_quote_ms'] < e['deadline_ms']
            assert o['first_quote_ms'] <= lo == hi < (at+e['hold']+1)*60000
            assert e['zone_low'] <= o['entry'] <= e['zone_high']
            slip = (.05 if stress else .02) if e['symbol']=='XAUUSD' else o['exit_before_slip']*(1.5 if stress else .5)/10000
            net = (side*(o['exit_before_slip']-o['entry'])-slip-o['commission_quote']-o['financing_quote'])/risk
            assert isclose(net, o['net_r'], abs_tol=1e-10)


def nominations(phases):
    nominees = []
    for key in phases['discovery']:
        base = [phases[p][key]['scenarios']['5'] for p in BLOCKS]
        gains = [(b['mean_win_r'] or 0)*b['wins'] for b in base]
        losses = [-(b['mean_loss_r'] or 0)*b['losses'] for b in base]
        if all(b['completed'] >= 30 and b['net_r'] > 0 and g >= 1.2*l for b,g,l in zip(base,gains,losses)) and sum(gains) >= 1.5*sum(losses):
            nominees.append(key)
    return nominees


def grade():
    old = OUT.parent / 'commercial-C-20261210'
    historical = json.loads((old/'payoff-static.json').read_text())
    frozen = {fingerprint(c)[:12]: c for c in json.loads((OUT/'frozen.json').read_text())}
    legacy = {k: {'definition': c, 'base': historical['pooled'][k]['scenarios']['5'],
                  'stress_15': historical['pooled'][k]['scenarios']['15_stress']} for k, c in frozen.items()}
    prior = json.loads((old/'payoff-replication.json').read_text())['pooled']['combined_primary']
    pins, phases, source, scanner, dates = {}, {}, {}, {}, {}
    parity, unavailable, gold_archives = {}, {}, {}
    def read(phase, suffix, protocol, manifest, manifests_key):
        path = REPORT / f'{phase}-{suffix}.json.gz'
        tape = read_gz(path)
        pins[path.name] = checksum(path)
        assert tape['protocol_sha256'] == checksum(REPORT/protocol) and tape['manifest_sha256'] == checksum(manifest)
        raw = json.loads(manifest.read_text())[manifests_key]
        records = [raw] if isinstance(raw, dict) else raw
        expected = {r['symbol']+'-'+r['month']: r['archive_sha256'] for r in records}
        for k, value in tape.get('archives', tape.get('sources', {})).items():
            assert value == (checksum(Path(k)) if k.startswith('docs/') else expected[k]), k
        return tape
    for phase in (*BLOCKS, 'june', 'july'):
        manifest, key = (OUT/'data-manifest.json', 'inputs') if phase in BLOCKS else (
            (old/'position-june-inputs.json', 'dealer') if phase=='june' else (OUT/'july-inputs.json', 'exness'))
        control = read(phase, 'gold-control', 'FOLLOWUP.md', manifest, key)
        gold_archives.update(control['archives'])
        parity[phase] = control['source_parity']
        unavailable[phase] = set(control['unavailable'])
        dates[phase] = control['dates']
        source[phase] = control['events']
        scanner[phase] = control['scanned']
        keys = ['NATIVE-GOLD-H1/gold']
        if phase in BLOCKS:
            for suffix, protocol in [('paths', 'PROTOCOL.md'), ('followup', 'FOLLOWUP.md')]:
                tape = read(phase, suffix, protocol, manifest, key)
                assert tape['dates'] == dates[phase]
                unavailable[phase].update(tape['unavailable'])
                source[phase] = source[phase]+tape['events']
                scanner[phase] = scanner[phase]+[e for e in tape['events'] if e['key']!='FX-H1-PULLBACK']
            keys += [r+'/'+s for r in RULES for s in SCOPES] + ['FX-SESSION-HOUR/fx', 'FX-H1-PULLBACK/fx']
        validate_events(source[phase], dates[phase])
        validate_events(scanner[phase], dates[phase])
        phases[phase] = {k: summarize([e for e in source[phase] if arm(e)==k], dates[phase]) for k in keys}
        phases[phase]['FX-GOLD-H1-MOMENTUM/gold'] = summarize(control['scanned'], dates[phase])
    source_nominees = [k for k in nominations(phases) if k != 'FX-GOLD-H1-MOMENTUM/gold']
    def scanner_arm(e):
        return 'NATIVE-GOLD-H1/gold' if e['key']=='FX-GOLD-H1-MOMENTUM' else arm(e)
    # Only standalones that passed the economic nomination receive a joint scanner replay.
    combined, source_combined = {}, {}
    for label, periods in [(p,[p]) for p in dates] + [('initial',list(BLOCKS)),('later',['june','july']),('all',list(dates))]:
        days = sum((dates[p] for p in periods), [])
        assert len(days) == len(set(days))
        rows = [e for p in periods for e in scanner[p] if scanner_arm(e) in source_nominees]
        combined[label] = summarize(rows, days)
        source_combined[label] = summarize([e for p in periods for e in source[p] if arm(e) in source_nominees], days)
    pins.update({str(p): checksum(p) for p in [old/'payoff-static.json', old/'payoff-replication.json', OUT/'frozen.json']})
    subscriber_file = REPORT/'subscriber-parity.json'
    subscriber = json.loads(subscriber_file.read_text())
    assert subscriber['archives'] == gold_archives and subscriber['actual_receipts'] is None
    for name, digest in subscriber['ledgers'].items():
        assert pins[name] == digest
    for phase, rec in subscriber['phases'].items():
        rows = [e for e in scanner[phase] if e['key'] == 'FX-GOLD-H1-MOMENTUM']
        assert rec['confirmed_ids'] == [e['identity'] for e in rows]
        assert rec['checks'].get('scenarios',0) == len(rows)*len(SCENARIOS)
        assert rec['checks'].get('settled',0) == sum('net_r' in o for e in rows for o in e['outcomes'].values())
    assert set(subscriber['phases']) == set(dates)
    pins[subscriber_file.name] = checksum(subscriber_file)
    transfer = combined['transfer']['scenarios']['5']
    sufficient_pf = ((transfer['profit_factor'] or 0) >= 1.5 or transfer['losses']==0 and transfer['wins']>0)
    channel_pass = (transfer['fills_per_weekday'] >= 4 and (transfer['expectancy_r'] or 0)>0 and sufficient_pf
                    and not subscriber['economic_discrepancies'])
    root = Path('supabase/functions/_shared')
    files = [HERE/f for f in ('signal_mode_gold.py', 'signal_mode_gold_scan.mjs', 'signal_mode_scan.mjs',
        'signal_mode_study.py', 'subscriber-parity.mjs', 'native.mjs', 'ticks.py', 'paper.py', 'portfolio.py', 'standalone_study.py', 'market.py', 'quotes.py')]
    files.extend(root/f for f in ('active-validation-runtime.ts', 'broker-strategy-families.ts', 'conditional-market.ts', 'vip-forex-subscriber.ts', 'vip-engine/types.ts',
        'vip-engine/indicators.ts', 'vip-engine/state_manager.ts', 'vip-engine/forex-gold-momentum.ts', 'vip-engine/forex-signal-mode.ts'))
    code = {str(p.relative_to(Path.cwd()) if p.is_absolute() else p): checksum(p) for p in files}
    return dict(subscriber_economic_discrepancies=len(subscriber['economic_discrepancies']), code_sha256=code, source_parity=parity, unavailable_archives={k:sorted(v) for k,v in unavailable.items()},
                channel_development_pass=channel_pass, source_portfolio=source_combined, paths_sha256=pins, standalone=phases, source_nominees=source_nominees, combined_scanner=combined,
                archived_standalones=legacy, prior_five_strategy_comparison=prior,
                qualification_status='independent_evaluation_sealed' if channel_pass else 'channel_development_criteria_failed',
                qualified_strategies=[], released_opportunities=0, historical_calendar_clearance=None, delivered=None,
                subscriber_receipts=None, independent_qualification='sealed', release_enabled=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('stage', choices=(*BLOCKS, 'grade', 'verify'))
    parser.add_argument('--followup', action='store_true')
    args = parser.parse_args()
    stage = args.stage
    if stage in BLOCKS:
        price(stage, args.followup)
    elif stage == 'grade':
        atomic_json(REPORT/'scorecard.json', grade())
    else:
        assert grade() == json.loads((REPORT/'scorecard.json').read_text())
        print('Standalone and combined scorecards match the retained paths.')
