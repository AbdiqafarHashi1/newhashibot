"""Research-only phased accounts, monthly reward cycles, and transfer evidence."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
import gzip
from hashlib import sha256
import json
from statistics import mean

from forex_prop_redesign_signals import (
    EXITS, FAMILIES, LONDON, OUT, all_paths, build_offers, load_quotes,
)

CAPITAL = 25_000
DEV = date(2026, 4, 1)
TRANSFER = date(2026, 7, 1)
END = date(2026, 11, 1)


@dataclass
class Position:
    path: object
    lots: float
    index: int = 0
    marked: float = 0.0


def month_starts(start, end):
    return [date(start.year, m, 1) for m in range(start.month, end.month)]


def dates(start, end):
    return (start + timedelta(days=i) for i in range((end-start).days))


def at(day, minute):
    return datetime.combine(day, time(minute//60, minute % 60), LONDON)


def payment_date(day):
    added = 0
    while added < 4:
        day += timedelta(days=1)
        added += day.weekday() < 5
    return day


def last_weekday(day):
    nxt = day + timedelta(days=1)
    while nxt.weekday() >= 5:
        nxt += timedelta(days=1)
    return day.weekday() < 5 and nxt.month != day.month


def usd_direction(offer):
    return offer.side * (1 if offer.symbol == 'USDJPY' else -1)


def choose_lots(balance, available, risk, existing, path, mode):
    remaining = max(0, balance * .30 - sum(p.path.notional_lot*p.lots/30 for p in existing))
    room = max(0, available*.016 - sum(p.path.risk_lot*p.lots for p in existing))
    raw = min(available*risk, room) / path.risk_lot
    raw = min(raw, remaining*30/path.notional_lot)
    step = .02 if mode == 'PARTIAL' else .01
    return int(raw/step + 1e-10)*step


def eligibility_balance(balance, peak, reward_days, instant, part, today, earliest, micro=False):
    profit = sum(reward_days.values())
    if earliest is None or today < earliest or profit < (CAPITAL*.05 if micro else 20):
        return None
    if not instant:
        return profit
    if max(reward_days.values(), default=0) > (.15 if micro else .3)*profit + 1e-8:
        return None
    floor = CAPITAL*.94 if micro else peak-CAPITAL*.10
    headroom = max(0, balance - floor - CAPITAL*.03)
    debit = min(profit, headroom) if part else profit if profit <= headroom+1e-8 else 0
    return debit if debit >= 20 else None


def run(paths, lineup, exit_mode, start, end, initial, risk_tuple, bank=False, split=False):
    micro = initial == 'MICRO'
    instant = initial in ('INSTANT','MICRO')
    stage = initial
    challenge_risk, funded_risk, instant_risk = risk_tuple
    balance = peak = report_peak = CAPITAL
    last_month = start.strftime('%Y-%m')
    month_net = 0.0
    monthly = defaultdict(lambda: {'trading_net': 0., 'debits': 0., 'cash_claimed': 0.,
                                    'cash_received': 0., 'entries': 0})
    for day in dates(start, end):
        monthly[day.strftime('%Y-%m')]
    stage_start, phase_after = start, start
    phase_days, stages, payouts, state, ledger = set(), [], [], 'ACTIVE', []
    reward_days, first_reward_trade, previous_claim = defaultdict(float), None, None
    maximum_dd, maximum_daily, gap_marks, total_entries = 0., 0., 0, 0
    stopped_on, failure_rule, first_funded_request = None, None, None
    daily_limit = .04 if micro else .03 if instant else .05

    for day in dates(start, end):
        month_key = day.strftime('%Y-%m')
        step = monthly[month_key]
        if month_key != last_month:
            month_net = 0.
            last_month = month_key
        if state == 'BREACHED' or day < phase_after:
            continue
        initial_today = balance
        firm_daily_floor = initial_today-(initial_today if micro else CAPITAL)*daily_limit
        prior_exit = {}
        positions = []
        offers = defaultdict(list)
        for path in paths.get(day, ()):
            if path.offer.family in lineup:
                offers[path.offer.minute].append(path)
        if offers:
            for minute in range(495, 696, 5):
                worst_cash, payments, normal_remainder = 0., 0., 0.
                closed = []
                for pos in positions:
                    marks = pos.path.marks
                    if pos.index == len(marks) or marks[pos.index][0] != minute:
                        worst_cash += pos.marked
                        normal_remainder += pos.marked
                        continue
                    accrued, adverse = 0., float('inf')
                    while pos.index < len(marks) and marks[pos.index][0] == minute:
                        _, booked, pessimistic, marked = marks[pos.index]
                        adverse = min(adverse, accrued + pessimistic)
                        accrued += booked
                        pos.marked = marked * pos.lots
                        pos.index += 1
                    worst_cash += adverse * pos.lots
                    payments += accrued * pos.lots
                    normal_remainder += pos.marked
                    if pos.index == len(marks):
                        closed.append(pos)
                worst_equity = balance + worst_cash
                overall = CAPITAL*.94 if micro else (peak if instant else CAPITAL) - CAPITAL*.10
                maximum_dd = max(maximum_dd, (report_peak-worst_equity)/report_peak)
                maximum_daily = max(maximum_daily, (initial_today-worst_equity)/CAPITAL)
                if worst_equity < max(firm_daily_floor, overall) - 1e-8:
                    state, stopped_on = 'BREACHED', day.isoformat()
                    failure_rule = 'DAILY' if worst_equity < firm_daily_floor else 'TOTAL'
                    break
                balance += payments
                reward_days[day] += payments
                month_net += payments
                step['trading_net'] += payments
                peak = max(peak, balance)
                report_peak = max(report_peak, balance + normal_remainder)
                for pos in closed:
                    ledger.append({'day':day.isoformat(),'stage':stage,'family':pos.path.offer.family,
                                   'opened':pos.path.offer.minute,'closed':minute,'lots':pos.lots,
                                   'symbol':pos.path.offer.symbol,'net':pos.path.net_lot*pos.lots,
                                   'reason':pos.path.exit_reason})
                    positions.remove(pos)
                    prior_exit[pos.path.offer.symbol] = minute
                if balance+normal_remainder < max(firm_daily_floor,
                    CAPITAL*.94 if micro else (peak if instant else CAPITAL)-CAPITAL*.10) - 1e-8:
                    state, stopped_on, failure_rule = 'BREACHED', day.isoformat(), 'POST_CLOSE_EQUITY'
                    break
                if stage in ('CHALLENGE','VERIFICATION') and not positions:
                    target = .10 if stage == 'CHALLENGE' else .05
                    if balance >= CAPITAL*(1+target) and len(phase_days) >= 4:
                        stages.append({'stage':stage,'start':stage_start.isoformat(),'completion':at(day,minute).isoformat(),
                                       'calendar_days':(day-stage_start).days,'entry_days':len(phase_days),'balance':balance})
                        stage = 'VERIFICATION' if stage == 'CHALLENGE' else 'FUNDED'
                        # All strategies are intraday. Wait a full 24 hours from the last phase close.
                        phase_after = day + timedelta(days=1)
                        stage_start = phase_after
                        phase_days = set()
                        balance = peak = report_peak = CAPITAL
                        first_reward_trade = None
                        reward_days.clear()
                        break
                if bank and stage in ('FUNDED','INSTANT','MICRO') and month_net >= CAPITAL*(.10/.8 if micro else .10/.9 if instant else .05):
                    continue
                if balance+normal_remainder < max(initial_today-CAPITAL*.02 if instant else initial_today-CAPITAL*.03,
                    CAPITAL*.95 if micro else (peak if instant else CAPITAL)-CAPITAL*.08):
                    continue
                wait_until = None if not stages else datetime.fromisoformat(stages[-1]['completion']) + timedelta(hours=24)
                if wait_until and at(day,minute) < wait_until:
                    continue
                for path in sorted(offers.get(minute, ()), key=lambda p:(lineup.index(p.offer.family),p.offer.symbol)):
                    if micro and minute-prior_exit.get(path.offer.symbol,-100)<10:
                        continue
                    if len(positions) >= 2 or any(p.path.offer.symbol == path.offer.symbol or
                        usd_direction(p.path.offer)==usd_direction(path.offer) for p in positions):
                        continue
                    risk = instant_risk if instant else funded_risk if stage == 'FUNDED' else challenge_risk
                    available = balance + sum(p.marked for p in positions)
                    lots = choose_lots(balance, available, risk, positions, path, exit_mode)
                    if micro:
                        remaining = min(10-sum(p.lots for p in positions), .01*CAPITAL/path.risk_lot)
                        step_lots = .02 if exit_mode == 'PARTIAL' else .01
                        lots = min(lots, max(0, int(remaining/step_lots+1e-10)*step_lots))
                    if lots <= 0:
                        continue
                    positions.append(Position(path,lots))
                    total_entries += 1
                    step['entries'] += 1
                    gap_marks += path.quote_gaps
                    phase_days.add(day)
                    if stage in ('FUNDED','INSTANT','MICRO') and first_reward_trade is None:
                        first_reward_trade = at(day,minute)
            if positions and state != 'BREACHED':
                raise ValueError(f'Unreconciled intraday position: {day} {initial}')
        if state == 'BREACHED' or stage not in ('FUNDED','INSTANT','MICRO') or first_reward_trade is None:
            continue
        claim_time = at(day,690)
        earliest = first_reward_trade if micro else (previous_claim or first_reward_trade) + timedelta(days=14)
        instant_day = micro or not instant or last_weekday(day) or (split and 14 <= day.day <= 16)
        if day.weekday() >= 5 or not instant_day:
            continue
        if not instant and initial == 'FUNDED' and not last_weekday(day):
            continue
        if not instant and initial == 'CHALLENGE' and first_funded_request:
            continue
        debit = eligibility_balance(balance,peak,reward_days,instant,split,claim_time,earliest,micro)
        if debit is None:
            continue
        customer_cash = debit * (.9 if instant and not micro else .8)
        cash_date = payment_date(day)
        payout = {'request': day.isoformat(),'modeled_receipt':cash_date.isoformat(),'gross_debit':debit,
                  'customer_cash':customer_cash,'reward_cycle_net':sum(reward_days.values()),
                  'best_day':max(reward_days.values()),'remaining_floor_buffer':None}
        if instant:
            payout['remaining_floor_buffer'] = balance-debit-(CAPITAL*.94 if micro else peak-CAPITAL*.10)
        payouts.append(payout)
        previous_claim = claim_time
        if stage == 'FUNDED' and first_funded_request is None:
            first_funded_request = day
        balance -= debit
        report_peak = max(balance, report_peak-debit)
        step['debits'] += debit
        step['cash_claimed'] += customer_cash
        if cash_date < end:
            monthly[cash_date.strftime('%Y-%m')]['cash_received'] += customer_cash
        reward_days.clear()

    balance_audit = sum(t['net'] for t in ledger)
    # Stage accounting can reset capital; compare only accounts that stay in a single phase.
    if not stages and state != 'BREACHED' and abs(balance-CAPITAL+sum(p['gross_debit'] for p in payouts)-balance_audit) > 1e-6:
        raise ValueError('Account cash did not reconcile')
    for key, info in monthly.items():
        info['trading_pct'] = 100*info['trading_net']/CAPITAL
        info['cash_claimed_pct'] = 100*info['cash_claimed']/CAPITAL
        info['cash_received_pct'] = 100*info['cash_received']/CAPITAL
    return {'state':state,'ending_stage':stage,'stages':stages,'starting_date':start.isoformat(),
            'ending_balance':balance,'entries':total_entries,'gap_marks':gap_marks,
            'worst_drawdown_pct':maximum_dd*100,'worst_daily_loss_pct_of_initial':maximum_daily*100,
            'stopped_on':stopped_on,'failure_rule':failure_rule,'monthly':dict(monthly),'payouts':payouts,
            'first_earned_payout_days':(date.fromisoformat(payouts[0]['request'])-start).days if payouts else None,
            'first_modeled_cash_days':(date.fromisoformat(payouts[0]['modeled_receipt'])-start).days
                if payouts and date.fromisoformat(payouts[0]['modeled_receipt']) < end else None,
            'trades':ledger}


def screen(all_studies, slice_start, slice_end):
    result = []
    for (exit_mode, cost), paths in all_studies.items():
        for family in FAMILIES:
            matches = [path for day, rows in paths.items() if slice_start <= day < slice_end
                       for path in rows if path.offer.family == family]
            realized = [p.net_lot/p.risk_lot for p in matches]
            result.append({'family':family,'exit':exit_mode,'cost':cost,'trades':len(matches),
                           'net_r':sum(realized),'expectancy_r':mean(realized) if realized else None,
                           'win_pct':100*sum(net>0 for net in realized)/len(realized) if realized else None})
    return result


def main():
    inputs, source = load_quotes()
    signals = build_offers(inputs)
    studies = {(mode, cost):all_paths(inputs,signals,mode,cost) for mode in EXITS for cost in (1.,1.5)}
    development = screen(studies,DEV,TRANSFER)
    ranked = sorted((r for r in development if r['cost']==1.5 and r['trades']>=15),
                    key=lambda r:(-(r['expectancy_r'] if r['expectancy_r'] is not None else -99),r['family'],r['exit']))
    qualified = [r for r in ranked if r['expectancy_r']>0]
    # Keep the best development row even when none pass as a diagnostic, without retrospectively selecting on transfer.
    selections = [('ALL',FAMILIES,'FIXED')]
    if ranked:
        top = ranked[0]
        selections.append(('LEAD',(top['family'],),top['exit']))
    if qualified:
        mode = qualified[0]['exit']
        picks = tuple(r['family'] for r in qualified if r['exit']==mode)
        if len(picks)>1:
            selections.append(('POSITIVE',picks,mode))
    transfer = screen(studies,TRANSFER,END)
    accounts, trades = [], {}
    for name, lineup, exit_mode in selections:
        for cost in (1.,1.5):
            paths = studies[exit_mode,cost]
            configs = []
            for risk in [(.005,.0025,.004),(.008,.005,.0075)]:
                for start in month_starts(DEV,END):
                    configs.append(('CHALLENGE',start,END,risk,False,False))
                for start in month_starts(TRANSFER,END):
                    end = date(start.year,start.month+1,1)
                    configs.append(('FUNDED',start,end,risk,False,False))
                for initial in ('FUNDED','INSTANT','MICRO'):
                    for bank in (False,True):
                        configs.append((initial,TRANSFER,END,risk,bank,False))
                    if initial == 'INSTANT':
                        configs.append((initial,TRANSFER,END,risk,False,True))
            for initial,start,end,risk,bank,split in configs:
                res = run(paths,lineup,exit_mode,start,end,initial,risk,bank,split)
                id_ = ':'.join(map(str,(name,cost,initial,start,end,risk[1],bank,split)))
                trades[id_] = res.pop('trades')
                accounts.append({'id':id_,'lineup':name,'selection':lineup,'exit':exit_mode,'cost':cost,
                                 'initial':initial,'risk':risk,'bank':bank,'split':split,'end':end.isoformat(),**res})
    packed = json.dumps(trades,separators=(',',':')).encode()
    packed = gzip.compress(packed,mtime=0)
    (OUT/'trades.json.gz').write_bytes(packed)
    (OUT/'receipt.json.gz').write_bytes(gzip.compress((json.dumps(
        {'schema':'forex-prop-redesign/v1','sources':source,'development':development,'selection':selections,
         'transfer':transfer,'offers':dict(Counter(o.family for rows in signals.values() for o in rows)),
         'trades_sha256':sha256(packed).hexdigest(),'accounts':accounts},indent=2,allow_nan=False)+'\n').encode(),mtime=0))


if __name__ == '__main__':
    from argparse import ArgumentParser

    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--stage-impulse', action='store_true',
                        help='Replay the stage-based campaign and Instant portfolio.')
    parser.add_argument('--adaptive', action='store_true',
                        help='Replay the latest three-engine adaptive Prop portfolio.')
    parser.add_argument('--session-runner', action='store_true',
                        help='Replay the single-engine XAUUSD session runner.')
    parser.add_argument('--m15-dual-session', action='store_true',
                        help='Replay the M15 sweep and pullback dual-session portfolio.')
    parser.add_argument('--trend-pullback', action='store_true',
                        help='Replay the H1-aligned M15 split trend pullback.')
    arguments = parser.parse_args()
    if arguments.trend_pullback:
        from forex_prop_trend_pullback import main as run_trend_pullback

        run_trend_pullback()
    elif arguments.m15_dual_session:
        from forex_prop_m15_dual_session import main as run_m15_dual_session

        run_m15_dual_session()
    elif arguments.session_runner:
        from forex_prop_xau_runner import main as run_session_runner

        run_session_runner()
    elif arguments.adaptive:
        from forex_prop_adaptive_campaign import main as run_adaptive

        run_adaptive()
    elif arguments.stage_impulse:
        from forex_prop_stage_campaign import main as run_stage_impulse

        run_stage_impulse()
    else:
        main()
