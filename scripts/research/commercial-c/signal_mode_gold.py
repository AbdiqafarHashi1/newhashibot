"""Compare the frozen native Gold entry and the integrated scanner on ordered dealer quotes."""
import argparse
from collections import Counter
import json
import subprocess

import numpy as np
import pandas as pd

from market import PERIODS, Panel, aggregate, clock, load_minutes
from paper import session
from quotes import CACHE, HERE, OUT, atomic_json, checksum, claim_usage, month_bounds, prepare
from signal_mode_study import BLOCKS, REPORT
from session_study import SCENARIOS, read_gz
from standalone_study import ordered_price
from ticks import merge_ranges, read_ticks
from study import compressed

LATER = {'june': ('2026-06', '2026-06-08', '2026-07-01'), 'july': ('2026-07', '2026-07-06', '2026-08-01')}


def inputs(phase):
    if phase == 'june':
        path = OUT.parent/'commercial-C-20261210/position-june-inputs.json'
        rows = [json.loads(path.read_text())['dealer']]
    elif phase == 'july':
        path = OUT/'july-inputs.json'
        rows = json.loads(path.read_text())['exness']
    else:
        path = OUT/'data-manifest.json'
        rows = json.loads(path.read_text())['inputs']
    return path, {(r['symbol'], r['month']): r for r in rows if r['symbol'] == 'XAUUSD'}


def restore():
    for phase, (month, _, _) in LATER.items():
        _, pinned = inputs(phase)
        claim_usage(CACHE, 'gold', *month_bounds(month), 'development', 'Mission-C')
        prepare(('XAUUSD', month), {}, pinned)


def run(phase, pinned_inputs=None, report=REPORT, protocol=REPORT/'FOLLOWUP.md'):
    if phase in LATER:
        month, start, end = LATER[phase]
        PERIODS[phase] = ([month], start, end)
    manifest, records = pinned_inputs or inputs(phase)
    panel = Panel(phase, symbols=[])
    dealer, unavailable, months = {}, [], []
    for month in panel.months:
        r = records.get(('XAUUSD', month))
        meta = CACHE/'quotes'/f'XAUUSD-{month}.json'
        if not r or not all(f.is_file() for f in (meta, meta.with_suffix('.npz'), meta.parent/r['url'].rsplit('/', 1)[-1])):
            unavailable.append(f'XAUUSD-{month}')
            continue
        local = json.loads(meta.read_text())
        if any(local[k] != r[k] for k in ('rows_sha256', 'archive_sha256', 'symbol', 'month')) or checksum(meta.parent/r['url'].rsplit('/', 1)[-1]) != r['archive_sha256']:
            raise ValueError('Native control input mismatch')
        dealer['XAUUSD-'+month] = r
        months.append(month)
    panel.months = months
    series = {'XAUUSD': []}
    if months:
        panel.quotes['XAUUSD'] = load_minutes('XAUUSD', months)
        bars = aggregate(panel.quotes['XAUUSD'], 5)
        series['XAUUSD'] = [[int(t)-5, *row[:9]] for t, row in zip(bars.index, bars.to_numpy().tolist())]
    temp = CACHE/'signal-mode'/phase
    temp.mkdir(parents=True, exist_ok=True)
    source, output = temp/'native-input.json.gz', temp/'native-output.json'
    compressed(source, dict(start=panel.start, end=panel.end, series=series))
    subprocess.run(['node', '--import', 'tsx', str(HERE/'signal_mode_gold_scan.mjs'), str(source), str(output)], check=True)
    native = json.loads(output.read_text())
    original = {(e['at']*60000, e['side']): e for e in native['events']}
    rolling = {(e['at'], 1 if e['direction']=='LONG' else -1): e for e in native['sourceOffers']}
    five_minute_opens = {row[0] for row in series['XAUUSD']}
    common = original.keys() & rolling.keys()
    parity = dict(native=len(original), rolling=len(rolling), matched=len(common),
        max_entry_difference=max((abs(original[k]['entry']-rolling[k]['entry']) for k in common), default=None),
        max_stop_difference=max((abs(original[k]['stop']-rolling[k]['stop']) for k in common), default=None),
        partial_trigger_hours=sum(any(m not in five_minute_opens for m in range(k[0]//60000-60, k[0]//60000, 5)) for k in rolling))
    events, scanned = [], []
    def event(at, entry, stop, side, key):
        if at+120 >= panel.end:
            return
        time = clock([at]).iloc[0]
        if time.day not in panel.daily:
            return
        risk = abs(entry-stop)
        return dict(key=key, identity=f'{key}:{at}:{side}', symbol='XAUUSD', at=at, watch=at, day=time.day, session=session(time),
                    side=side, entry=entry, stop=stop, risk=risk, target=.75, target_price=entry+side*.75*risk, hold=120,
                    zone=.35, zone_low=entry-.35*risk, zone_high=entry+.35*risk, score=0, deadline_ms=(at+16)*60_000)
    for e in native['events']:
        row = event(e['at'], e['entry'], e['stop'], e['side'], 'NATIVE-GOLD-H1')
        if row: events.append(row)
    for p in native['scanned']:
        row = event(p['at']//60000, p['entry'], p['targets']['sl'], 1 if p['direction']=='LONG' else -1, 'FX-GOLD-H1-MOMENTUM')
        if row:
            row['identity'] = p['id']
            row['watch'] = p['watchAt']//60000
            win = p['entryWindow']
            assert abs(row['target_price'] - p['targets']['tp1']) < 1e-8
            assert (row['zone_low'], row['zone_high'], row['deadline_ms'], (row['at']+row['hold'])*60000) == (
                win['zone_low'], win['zone_high'], win['entry_deadline_ms'], win['exit_ms'])
            scanned.append(row)
    ordered_price(panel, events + scanned, dealer)
    compressed(report/f'{phase}-gold-control.json.gz', dict(dates=panel.daily, manifest_sha256=checksum(manifest),
               archives={k:r['archive_sha256'] for k,r in dealer.items()}, protocol_sha256=checksum(protocol),
               native=native['stats']['gold.native-momentum-60-24-2-5'], scanner_funnel=native['counts'],
               unavailable=unavailable, source_parity=parity,
               rolling_source_offers=native['sourceOffers'], events=events, scanned=scanned))
    print(phase, len(events), 'native;', len(scanned), 'scanner plans')


def subscriber_parity():
    """Replay every integrated Gold confirmation through the product's subscriber pricing code."""
    phases, archive_pins, ledger_pins, differences = {}, {}, {}, []
    maximum = 0.
    with subprocess.Popen(['node', str(HERE/'subscriber-parity.mjs')], text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as worker:
        for phase in (*BLOCKS, *LATER):
            path = REPORT/f'{phase}-gold-control.json.gz'
            tape = read_gz(path)
            rows = tape['scanned']
            ledger_pins[path.name] = checksum(path)
            counts, states = Counter(), Counter()
            phases[phase] = dict(confirmed_ids=[e['identity'] for e in rows], checks=counts, classifications=states)
            if not rows:
                continue
            ranges = merge_ranges(rows, {'FX-GOLD-H1-MOMENTUM': {'hold': 120}})
            hits = []
            for (symbol, month), record in sorted(inputs(phase)[1].items()):
                key = symbol+'-'+month
                if key not in tape['archives']:
                    continue
                assert tape['archives'][key] == record['archive_sha256']
                archive_pins[key] = record['archive_sha256']
                hits.append(read_ticks(symbol, ranges, record))
            ticks = np.concatenate(hits)
            for e in rows:
                at, end = e['at']*60000, (e['at']+e['hold'])*60000
                start, stop = ticks[:,0].searchsorted([at,end+60000])
                confirmation = dict(signal_status='CONFIRMED', channel='vip_forex_gold', strategy_id=e['key'],
                    parent_conditional_id=e['identity'], symbol=e['symbol'], direction='LONG' if e['side']==1 else 'SHORT',
                    timestamp_utc=pd.Timestamp(at, unit='ms', tz='UTC').isoformat(), entry_price=e['entry'], sl=e['stop'],
                    tp1=e['target_price'], tp2=e['target_price'], entry_window=dict(zone_low=e['zone_low'],
                    zone_high=e['zone_high'], entry_deadline_ms=e['deadline_ms'], exit_ms=end))
                packet = dict(confirmation=confirmation, ticks=ticks[start:stop].tolist(), asOf=end+60000)
                worker.stdin.write(json.dumps(packet, separators=(',',':'))+'\n')
                worker.stdin.flush()
                observed = json.loads(worker.stdout.readline())
                for key, _, _ in SCENARIOS:
                    original, actual = e['outcomes'][key], observed[key]
                    states[original['state']+'/'+actual['state']] += 1
                    counts['scenarios'] += 1
                    cash = 'net_r' in original
                    match = cash == (actual['net_r'] is not None)
                    if cash and match:
                        delta = abs(actual['net_r']-original['net_r'])
                        maximum = max(maximum, delta)
                        match = (delta < 1e-9 and actual['entry_ms'] == original['first_quote_ms']
                            and actual['exit_ms'] == original['exit_time_bounds_ms'][0] and actual['net_win'] == (original['net_r']>0)
                            and actual['state'].lower() == original['state'])
                        counts['settled'] += 1
                    if not match:
                        differences.append(dict(phase=phase, setup=e['identity'], scenario=key, research=original, subscriber=actual))
        worker.stdin.close()
        if worker.wait(timeout=20):
            raise ValueError('Subscriber replay failed')
    atomic_json(REPORT/'subscriber-parity.json', dict(phases=phases, archives=archive_pins, ledgers=ledger_pins,
                maximum_net_r_difference=maximum, economic_discrepancies=differences, actual_receipts=None))
    print(sum(len(v['confirmed_ids']) for v in phases.values()), 'scanner plans;', len(differences), 'economic differences')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('phase', choices=(*BLOCKS, *LATER, 'restore', 'subscriber'))
    phase = parser.parse_args().phase
    if phase == 'restore':
        restore()
    elif phase == 'subscriber':
        subscriber_parity()
    else:
        run(phase)
