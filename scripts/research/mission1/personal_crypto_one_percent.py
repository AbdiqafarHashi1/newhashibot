"""Frozen 1% price target research, never an order or release writer."""
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

from commercial_d import load, month
from commercial_e import load_broader
from crypto_development import DevelopmentAccount, ROOT
from prepare_crypto_validation import aggregate

OUT = ROOT / 'docs/research/personal-crypto-one-percent-20261205'
DAY, HOUR, M15 = 86_400_000, 3_600_000, 900_000
OPEN_RECLAIM, HOURLY = 'M15_DAILY_OPEN_RECLAIM', 'H1_MOMENTUM_CONTINUATION'
LIMITS = dict(daily_loss_pct=4, peak_loss_pct=18, correlated_open_risk_pct=3, entry_margin_pct=30, max_positions=3)
LINEUPS = {'RECLAIM': [OPEN_RECLAIM], 'MOMENTUM': [HOURLY], 'COMBINED': [OPEN_RECLAIM, HOURLY]}


def signal(symbol, strategy, side, at, conviction):
    return dict(symbol=symbol, strategy_id=strategy, side=side, at=at, conviction=conviction)


def offers(symbol, rows, start, end):
    hours = aggregate(rows, '15m', '1h')
    days = {}
    ranges = {}
    used = set()
    output = []
    for i, row in enumerate(rows):
        day = row['t'] // DAY
        if row['t'] % DAY == 0:
            days[day] = row['o']
        ranges.setdefault(day, []).append(row)
        at = row['t'] + M15
        if not start <= at < end or not 2 * HOUR <= at % DAY <= 16 * HOUR:
            continue
        previous = ranges.get(day - 1, [])
        if len(previous) != 96 or day not in days or i < 3:
            continue
        opening = days[day]
        side = (previous[-1]['c'] > previous[0]['o']) - (previous[-1]['c'] < previous[0]['o'])
        if not side or (day, side) in used:
            continue
        if all(side * (r['c'] - opening) < 0 for r in rows[i-3:i]) and side * (row['c']/opening-1) >= .0005:
            used.add((day, side))
            output.append(signal(symbol, OPEN_RECLAIM, side, at, side*(row['c']/opening-1)))
    for i in range(24, len(hours)):
        at = hours[i]['t'] + HOUR
        if not start <= at < end:
            continue
        close = hours[i]['c']
        prev = hours[i-1]['c']
        current = [r['c'] for r in hours[i-6:i]]
        lagged = [r['c'] for r in hours[i-7:i-1]]
        anchor = hours[i-24]['c']
        if close > max(current) and prev <= max(lagged) and close > anchor:
            output.append(signal(symbol, HOURLY, 1, at, close/max(current)-1))
        if close < min(current) and prev >= min(lagged) and close < anchor:
            output.append(signal(symbol, HOURLY, -1, at, 1-close/min(current)))
    active = {day for day, bars in ranges.items() if len(bars) == 96 and start <= day * DAY < end}
    movement = {day for day in active if (max(b['h'] for b in ranges[day]) - min(b['l'] for b in ranges[day])) / days[day] >= .01}
    return output, movement


class DailyCappedAccount(DevelopmentAccount):
    def __init__(self, name, ids, risk, leverage, stress, specs, start, end):
        super().__init__(name, ids, 5000, risk, leverage, stress, specs, start, end, limits=LIMITS,
                         profile='FIXED_RISK', timing='NEXT_OPEN')
        self.entries_per_day = Counter()

    def admit_at_open(self, at, opening, candidates, marks):
        day = at // DAY
        # Observe gaps before considering entries and retain the ordinary Account limits.
        self.step(at, {}, opening, [], {}, marks)
        for s in candidates:
            if s['strategy_id'] not in self.ids:
                continue
            if self.entries_per_day[day] >= 3:
                self.blocked['THREE_DAILY_ENTRIES'] += 1
                continue
            current_open = opening.get(s['symbol'])
            if current_open is None:
                self.blocked['MISSING_NEXT_OPEN'] += 1
                continue
            side = s['side']
            entry = current_open['o'] * (1 + side * (.001 if self.stress else .0003))
            target = entry * (1 + side * .01)
            bracket = dict(s, reference=entry, stop=entry * (1 - side * .005), tp1=target,
                           target=target, maximum_hold_ms=6 * HOUR, partial_fraction=0)
            before = self.sequence
            self.step(at, {}, opening, [bracket], {}, marks)
            self.entries_per_day[day] += self.sequence - before


def run_cases(data, candidates, prices, configurations):
    start, end = data['start'], data['end']
    opened, closed, funding, due = defaultdict(dict), defaultdict(dict), defaultdict(lambda: defaultdict(list)), defaultdict(list)
    accounts = {key: DailyCappedAccount(key[0], LINEUPS[key[0]], key[1], key[2], key[3], data['specs'], start, end)
                for key in configurations}
    samples = {key: {} for key in accounts}
    for symbol, rows in prices.items():
        for bar in rows:
            opened[bar['t']][symbol] = bar
            closed[bar['t'] + M15][symbol] = bar
    for symbol, rows in data['funding'].items():
        for f in rows:
            funding[int(f['fundingTime'])][symbol].append(f)
    for s in candidates:
        due[s['at']].append(s)
    marks = {}
    prev_month = month(start)
    for at in sorted(set(opened) | set(closed) | set(funding)):
        if not start <= at <= end:
            continue
        marks.update({s: b['c'] for s, b in closed[at].items()})
        live_month = month(at)
        for key, account in accounts.items():
            account.step(at, closed[at], {}, [], funding[at], marks)
            if live_month != prev_month:
                samples[key][prev_month] = account.equity(marks)
        prev_month = live_month
        marks.update({s: b['o'] for s, b in opened[at].items()})
        ranked = sorted(due[at], key=lambda s: (-s['conviction'], s['strategy_id'], s['symbol']))
        if at < end:
            for account in accounts.values():
                account.admit_at_open(at, opened[at], ranked, marks)
    result = {}
    for (name, risk, leverage, stress), account in accounts.items():
        state = account.finish(marks)
        curves = samples[(name, risk, leverage, stress)]
        curves[month(end-1)] = account.balance
        previous_equity = account.initial
        monthly = {}
        for m, equity in sorted(curves.items()):
            monthly[m] = {'return_pct': round(100*(equity/previous_equity-1), 4),
                          'complete': m != month(end-1) or datetime.fromtimestamp(end/1000, timezone.utc).day == 1}
            previous_equity = equity
        sides = Counter(f['side'] for f in account.fills)
        result[(name, risk, leverage, stress)] = {
            'entries': account.sequence, 'active_dates': sum(n>0 for n in account.entries_per_day.values()),
            'days_at_daily_cap': sum(n==3 for n in account.entries_per_day.values()),
            'calendar_days': (end-start)//DAY, 'long_entries': sides[1], 'short_entries': sides[-1],
            'target_exits': account.events['TARGET'], 'return_pct': round(state['return_pct'], 4),
            'profit_factor': state['profit_factor'], 'drawdown_pct': round(state['close_sampled_drawdown_pct'], 4),
            'fee_cash': round(state['commission_money'], 2), 'funding_net_paid': round(state['funding_net_paid'], 2),
            'monthly': monthly, 'declines': state['blocked'],
        }
    return result


def main():
    fixed = [(name, 1, 10, stress) for name in LINEUPS for stress in (False, True)]
    evidence = {}
    models = {}
    for scope in ('HISTORY', 'NOVEMBER'):
        data, _, digest = (load if scope == 'HISTORY' else load_broader)(scope)
        start, end = data['start'], data['end']
        rows = {}
        candidates = []
        days_with_move = set()
        for symbol, p in data['prices'].items():
            base = p['rows'] if p['timeframe'] == '15m' else aggregate(p['rows'], '5m', '15m')
            if [r['t'] for r in base if start <= r['t'] < end] != list(range(start, end, M15)):
                raise ValueError(f'INCOMPLETE_15M_SOURCE: {scope} {symbol}')
            rows[symbol] = base
            selected, moves = offers(symbol, base, start, end)
            candidates.extend(selected)
            days_with_move.update(moves)
        scored = run_cases(data, candidates, rows, fixed)
        evidence[scope] = {'source_hash':digest,'symbols':sorted(rows), 'one_percent_range_days':len(days_with_move),
                           'raw_candidates':Counter(s['strategy_id'] for s in candidates)}
        models[scope] = (data, candidates, rows, scored)
    advance = []
    for name in LINEUPS:
        history, november = (models[s][3][(name, 1, 10, True)] for s in ('HISTORY', 'NOVEMBER'))
        if all((sample['profit_factor'] or 0)>1 for sample in (history, november)) and sum(
            m['complete'] and m['return_pct']>0 for m in history['monthly'].values()
        ) >= 2:
            advance.append(name)
    for scope, (data, candidates, rows, scored) in models.items():
        if advance:
            sizing = [(name,risk,lev,stress) for name in advance for risk,lev in [(1,5),(1.5,5),(1.5,10),(2,5),(2,10)]
                      for stress in (False,True)]
            scored.update(run_cases(data, candidates, rows, sizing))
        evidence[scope]['results'] = {':'.join(map(str,key)):value for key,value in scored.items()}
    payload = {'qualified_for_sizing_comparison':advance, 'scopes':evidence,
               'protocol_sha256':hashlib.sha256((OUT/'PROTOCOL.md').read_bytes()).hexdigest(),
               'runner_sha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}
    (OUT/'receipt.json').write_text(json.dumps(payload,indent=2,allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
