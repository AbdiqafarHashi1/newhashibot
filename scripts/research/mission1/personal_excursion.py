"""Attribute saved swing decisions to completed native bars before their closing interval."""
import gzip
import json
from collections import defaultdict
from statistics import median
from bisect import bisect_right

from commercial_d import ROOT, OUT as PRIOR, load

OUT = ROOT / 'docs/research/mission1-crypto-personal-e-20261203'
BAR = 900000


def measure(d, fills, prices, frames, times):
    side = fills[0]['side']
    risk = abs(d['entry'] - d['initial_stop'])
    end = bisect_right(times, d['opened'] - 14400000)
    window = frames[max(0, end-15):end]
    atr = (sum(max(b['h']-b['l'], abs(b['h']-a['c']), abs(b['l']-a['c'])) for a,b in zip(window,window[1:])) / 14 if len(window)==15 else None)
    bars = [prices[t] for t in range(d['opened'], d['closed'] - BAR, BAR)]
    favorable = [side * (b['h' if side == 1 else 'l'] - d['entry']) / risk for b in bars]
    adverse = [side * (b['l' if side == 1 else 'h'] - d['entry']) / risk for b in bars]
    closes = [side * (b['c'] - d['entry']) / risk for b in bars]
    peak = max([0, *favorable])
    gross_r = sum(f['gross'] for f in fills) / (risk * d['quantity'])
    first = next((15 * i for i, r in enumerate(closes, 1) if r > 0), None)
    gate = len(bars) >= 16 and max(closes[:16]) <= 0
    # Compare still-open quantity at the landmark to its later gross exit cash.
    later = [f for f in fills if f['at'] > d['opened'] + 16 * BAR]
    avoided = sum(side * (bars[15]['c'] - f['exit']) * f['quantity'] for f in later) if gate else None
    return dict(id=d['position_id'], symbol=d['symbol'], strategy=d['strategy_id'],
                side=side, stop_distance_in_4h_atr14_sma=risk/atr if atr else None, opened=d['opened'], exit_reason=d['reason'], holding_minutes=d['holding_minutes'],
                terminal=d['reason']=='TERMINAL_CLOSE', net=d['net'], net_r=d['net']/d['risk_money'],
                first_favorable_close_minutes=first, preclose_mfe_price_r=peak,
                preclose_mae_price_r=min([0, *adverse]),
                first_peak_bar_end_minutes=(1+favorable.index(peak))*15 if peak else None,
                peak_less_realized_gross_price_r=peak-gross_r, eligible=gate, avoided_gross_cash=avoided)


def main():
    protocol = json.loads((OUT/'protocol.json').read_text())
    cases = json.load(gzip.open(PRIOR/'risk-receipts.json.gz'))['cases']
    receipt = {}
    for scope in [protocol['development'], protocol['known_check']]:
        data, _, source_hash = load(scope)
        prices = {s:{b['t']:b for b in p['rows']} for s,p in data['prices'].items()}
        frames = {s: data['frames'][s]['4h'] for s in prices}
        times = {s: [b['t'] for b in rows] for s,rows in frames.items()}
        for stress in (False, True):
            key = f"{scope}:{protocol['account']}:{stress}"
            case = cases[key]
            fills = defaultdict(list)
            for f in case['exit_fills']:
                fills[f['position_id']].append(f)
            rows = [measure(d, fills[d['position_id']], prices[d['symbol']], frames[d['symbol']], times[d['symbol']]) for d in case['decisions']]
            affected = [r for r in rows if r['eligible']]
            summary = case['summary']
            receipt[key] = dict(input_sha256=source_hash, trades=len(rows),
                active_entry_days=len({r['opened']//86400000 for r in rows}), eligible=len(affected),
                avoided_gross_cash=sum(r['avoided_gross_cash'] for r in affected),
                months=summary['months'], fees=summary['fees'], side=summary['side'],
                capacity_and_other_rejections=summary['blocked'], drawdown_pct=summary['close_sampled_drawdown_pct'],
                net_cash=sum(r['net'] for r in rows), net_r=sum(r['net_r'] for r in rows),
                by_symbol={s:sum(r['net'] for r in rows if r['symbol']==s) for s in prices},
                losses_previously_above_1r=sum(r['net']<0 and r['preclose_mfe_price_r']>=1 for r in rows),
                median_minutes_to_final_event={reason:median(r['holding_minutes'] for r in rows if r['exit_reason']==reason) for reason in sorted({r['exit_reason'] for r in rows})},
                rows=rows)
            print(key, len(rows), len(affected), round(receipt[key]['avoided_gross_cash'],2))
    (OUT/'excursions.json').write_text(json.dumps(receipt,indent=2,allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
