"""Local, operator-controlled multi-firm prop planner. No provider writes."""
import argparse
from hashlib import sha256
import json
from math import isfinite
from pathlib import Path
import re
import sys
from time import time

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT/'scripts/research/mission1'), str(ROOT/'v2/execution/prop-multi')]

from crypto_prop_2step_campaign import SLIP, TAKER, iso
from crypto_prop_2step_data import HOUR
from crypto_prop_2step_signals import DAY, DONCHIAN
from prop_state_io import exclusive, read_state, save_atomic
from crypto_prop_profiles import (
    account_guard, closed_result, defense_state, evaluation_pnl, evaluation_risk,
    evaluation_tier, harvest, load_profiles, quality_filter, risk_fraction, selection, slot_allows, throttle,
)
from crypto_prop_ten_coin import SYMBOL_UNIVERSE, macro_filter, raw_lineup
from router import route


def fingerprint(value):
    return sha256(json.dumps(value, sort_keys=True, allow_nan=False, separators=(',', ':')).encode()).hexdigest()


def number(value, low=None):
    if type(value) not in (float, int) or not isfinite(value) or (low is not None and value < low):
        raise ValueError('Invalid numeric account or quote field')
    return value


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_.:-]{1,100}', value):
        raise ValueError('Invalid identifier')
    return value


def snapshot_check(snapshot, now, *, allow_live=False):
    if snapshot.get('environment') not in ({'DEMO','LIVE'} if allow_live else {'DEMO'}):
        raise ValueError('Only DEMO snapshots are accepted')
    identifier(snapshot['account_id'])
    asof = snapshot['as_of']
    if type(asof) is not int or not 0 <= now-asof <= 60:
        raise ValueError('Fresh account snapshot required')
    for field in ('equity', 'balance', 'starting_balance', 'day_open_balance'):
        number(snapshot[field], .01)
    number(snapshot['booked_month_profit'])
    if type(snapshot['day_open_at']) is not int or not 0 <= asof-snapshot['day_open_at'] <= 26*HOUR:
        raise ValueError('Valid provider day anchor required')
    if type(snapshot['closed_sequence']) is not int or snapshot['closed_sequence'] < 0:
        raise ValueError('Valid closed-position cursor required')
    if type(snapshot['pending_orders']) is not int or snapshot['pending_orders'] < 0:
        raise ValueError('Explicit broker pending-order count required')
    symbols = set()
    for p in snapshot['positions']:
        identifier(p['position_id'])
        identifier(p['venue_symbol'])
        if p['symbol'] not in SYMBOL_UNIVERSE or p['symbol'] in symbols or p['side'] not in ('long', 'short'):
            raise ValueError('Unsupported or duplicated broker position')
        symbols.add(p['symbol'])
        number(p['quantity'], 1e-12)
    if not isinstance(snapshot['ack_ids'], list) or any(not isinstance(x,str) for x in snapshot['ack_ids']):
        raise ValueError('Explicit draft acknowledgments required')
    return asof


def apply_closed(state, snapshot, stage):
    latest = snapshot['closed_sequence']
    if latest < state['closed_sequence']:
        raise ValueError('Stale closed-position cursor')
    events = snapshot['closed_since_cursor']
    first = state['closed_sequence']+1
    if [x['sequence'] for x in events] != list(range(first,latest+1)):
        raise ValueError('Supply every fully closed position since the stored cursor')
    seen = set()
    for event in events:
        position_id = identifier(event['position_id'])
        at = event['closed_at']
        if position_id in seen or type(at) is not int or not state['closed_at'] <= at <= snapshot['as_of']:
            raise ValueError('Invalid closed-position order')
        seen.add(position_id)
        state['streak'], state['resume_at'] = closed_result(
            stage, state['streak'], state['resume_at'], number(event['net']), at,
            defense=state.get('eval_defense', False))
        state['closed_at'] = at
    state['closed_sequence'] = latest


def select_profile(state, request, now, *, allow_live=False):
    snapshot = request['snapshot']
    at = snapshot_check(snapshot,now,allow_live=allow_live)
    profile_id, stage = request['firm_profile'], request['account_stage']
    profile = selection(profile_id, stage)
    bright_contract(profile, stage, snapshot, at)
    if not state and request['expected_revision'] != 0:
        raise ValueError('Selection revision changed')
    if state:
        if request['expected_revision'] != state['revision']:
            raise ValueError('Selection revision changed')
        if (at < state['as_of'] or snapshot['account_id'] != state['account_id']
                or snapshot['starting_balance'] != state['starting_balance']
                or snapshot['environment'] != state.get('environment','DEMO')):
            raise ValueError('Verify the currently bound account before switching')
        if state['firm_profile'] == profile_id and state['account_stage'] == stage and state['profile_hash'] == fingerprint(profile):
            return state
        if state['static_locked']:
            raise ValueError('Static lock requires a separately provisioned account state')
    if snapshot['positions'] or snapshot['pending_orders'] or (
        state and set(state['pending_ids'])-set(snapshot['ack_ids'])
    ):
        raise ValueError('Reconcile pending drafts and observed inventory before switching')
    same_stage = state is not None and stage == state['account_stage']
    if same_stage and snapshot['closed_sequence'] != state['closed_sequence']:
        raise ValueError('Reconcile closed-position events before switching within a stage')
    next_state = dict(revision=(state['revision'] if state else 0)+1,
                firm_profile=profile_id, account_stage=stage, account_id=snapshot['account_id'],
                environment=snapshot['environment'],
                starting_balance=snapshot['starting_balance'],
                profile_hash=fingerprint(profile), as_of=at, closed_sequence=snapshot['closed_sequence'],
                closed_at=at, streak=0, resume_at=0, reduced=False, eval_defense=False, static_locked=False,
                day_lock=0, month_lock=None, stage_review=False, last_signal_at=0, last_snapshot_hash=None,
                last_result=None, pending_ids=[])
    if same_stage:
        fields = ('streak','resume_at','reduced','day_lock','month_lock','stage_review','last_signal_at','closed_at')
        next_state.update({key:state[key] for key in fields})
        next_state['eval_defense'] = state.get('eval_defense', False)
    return next_state


def confirmed_signals(market, boundary, *, c6_quality='baseline_adx22'):
    rows = {}
    if set(market) != set(SYMBOL_UNIVERSE):
        raise ValueError('All ten symbols require confirmed hourly inputs')
    for symbol in SYMBOL_UNIVERSE:
        bars = market[symbol]
        if not 1800 <= len(bars) <= 2800:
            raise ValueError('Supply 75–116 days of confirmed hour bars per symbol')
        start = boundary-len(bars)*HOUR
        clean = {}
        for i, bar in enumerate(bars):
            at = start+i*HOUR
            if bar['t'] != at:
                raise ValueError('Hourly bars are stale, open or noncontiguous')
            o,h,l,c = (number(bar[key], 1e-12) for key in ('o','h','l','c'))
            if not l <= min(o,c) <= max(o,c) <= h:
                raise ValueError('Invalid candle')
            clean[at] = dict(t=at,o=o,h=h,l=l,c=c,v=number(bar['v'],0))
        rows[symbol] = clean
    offers, trails = raw_lineup(rows,boundary,boundary+HOUR,c6_quality=c6_quality)
    gated = macro_filter(rows, offers, SYMBOL_UNIVERSE).get(boundary, [])
    return gated, trails, rows['BTCUSDT'][boundary-HOUR]


def live_quote(request, symbol, at):
    quote = request['quotes'][symbol]
    if type(quote['observed_at']) is not int or not 0 <= at-quote['observed_at'] <= 30:
        raise ValueError('Fresh bound market quote required')
    number(quote['reference'],1e-12)
    identifier(quote['venue_symbol'])
    return quote


def bright_contract(profile, stage, snapshot, at):
    rules = profile.get('provider_rules')
    if rules is None:
        return snapshot['equity'], snapshot['day_open_balance'], True, True, True
    if snapshot.get('provider_contract') != rules['contract']:
        raise ValueError('Bright preset requires a verified current Bright 2-Step contract')
    equity = min(snapshot['balance'],snapshot['equity'])
    day_open = max(snapshot['day_open_balance'],number(snapshot['day_open_equity'], .01))
    if stage != 'FUNDED':
        days = snapshot['provider_profitable_days']
        if type(days) is not int or days < 0:
            raise ValueError('Bright requires the current phase profitable-day count')
        return equity, day_open, days >= rules['minimum_profitable_days'], True, True
    anchor = snapshot.get('provider_payout_cycle_first_trade_at')
    if anchor is not None and (type(anchor) is not int or not 0 < anchor <= at):
        raise ValueError('Invalid Bright payout cycle anchor')
    eligible = anchor is not None and at >= anchor+rules['payout_cycle_days']*DAY
    return equity, day_open, True, eligible, snapshot.get('provider_funded_entry_allowed') is True


def plan(state, request, now, *, allow_live=False, evaluation_target=None):
    if state is None:
        raise ValueError('Select a firm profile first')
    if state['firm_profile'] == 'CFT_BRIGHT_2STEP':
        raise ValueError('Select CFT_2STEP or BRIGHT_2STEP while flat to migrate the retired profile')
    profile = selection(state['firm_profile'], state['account_stage'])
    if request['expected_revision'] != state['revision'] or fingerprint(profile) != state['profile_hash']:
        raise ValueError('Firm profile or revision changed; reselect while flat')
    snapshot = request['snapshot']
    at = snapshot_check(snapshot,now,allow_live=allow_live)
    if (snapshot['account_id'] != state['account_id'] or at < state['as_of']
            or snapshot['starting_balance'] != state['starting_balance']
                or snapshot['environment'] != state.get('environment','DEMO')):
        raise ValueError('Snapshot does not match the bound account')
    digest = fingerprint(request)
    if digest == state['last_snapshot_hash']:
        return state['last_result']
    if state['last_result'] is not None and at == state['as_of']:
        raise ValueError('Account snapshot timestamp must advance')
    pending = set(state['pending_ids'])-set(snapshot['ack_ids'])

    stage = state['account_stage']
    starting, equity, balance = (snapshot[key] for key in ('starting_balance','equity','balance'))
    day_open = snapshot['day_open_at']
    if day_open < state['day_lock']:
        raise ValueError('Provider day anchor moved backwards')
    guard_equity, guard_day_open, phase_eligible, payout_eligible, entry_eligible = bright_contract(
        profile,stage,snapshot,at)
    pnl = None if stage == 'FUNDED' else evaluation_pnl(equity,starting)
    if pnl is not None:
        state['eval_defense'] = profile['evaluation_ramp'].get('defense_enabled',True) and defense_state(
            pnl,state.get('eval_defense',False))
        if not state['eval_defense']:
            state['streak'], state['resume_at'] = 0, 0
    apply_closed(state,snapshot,stage)
    state['reduced'] = throttle(profile,stage,state['reduced'],equity,starting)
    risk = (evaluation_risk(profile,stage,pnl) if pnl is not None
            else risk_fraction(profile,stage,state['reduced']))
    orders = []
    def emit(action, **payload):
        action_id = 'hbpf-'+fingerprint([state['account_id'],state['revision'],at,action,payload])[:28]
        orders.append(route(profile['adapter'],dict(id=action_id,account_id=state['account_id'],
                           revision=state['revision'],firm_profile=state['firm_profile'],
                           account_stage=stage,as_of=at,action=action,**payload)))

    def flatten(reason):
        for p in snapshot['positions']:
            emit('CLOSE', reason=reason, reduce_only=True,
                 **{k:p[k] for k in ('symbol','position_id','side','quantity','venue_symbol')})

    guard = account_guard(profile,stage,guard_equity,starting,guard_day_open,
                          fixed_daily=snapshot.get('daily_loss_fixed_basis') is True)
    if guard == 'STATIC_GUARD':
        state['static_locked'] = True
    elif guard:
        state['day_lock'] = day_open
    month_end = request.get('month_end_at')
    if month_end is not None and (type(month_end) is not int or not 0 <= at-month_end <= 60
                                  or iso(month_end)[:7] == iso(month_end-1)[:7]):
        raise ValueError('Invalid month-end close boundary')
    month = iso(month_end-1 if month_end is not None else at)[:7]
    gross = harvest(profile,starting,balance,snapshot['booked_month_profit'],False)
    if gross is None and month_end is not None:
        gross = harvest(profile,starting,balance,snapshot['booked_month_profit'],True)
    target = profile['eval_targets'].get(stage)
    credited = (number(snapshot['credited_evaluation_profit']) if profile['adapter']=='BYBIT_API'
                and target is not None else balance-starting)
    # A runner may reconcile its own native protection separately from working
    # entry orders. No new entry is allowed without certified account inputs.
    blocked = bool(pending or snapshot['pending_orders'])
    boundary = at//HOUR*HOUR
    reason = None
    if state['static_locked'] or guard:
        reason = guard or 'STATIC_GUARD'
        if not blocked:
            flatten(reason)
    elif blocked:
        reason = 'RECONCILIATION_PENDING'
    elif stage == 'FUNDED' and payout_eligible and gross is not None and state['month_lock'] != month:
        if snapshot['positions']:
            flatten('PAYOUT_HARVEST')
        elif balance-gross >= starting*(1+profile['static_floor_guard']):
            emit('PAYOUT_REVIEW',gross_profit=gross,month=month)
            state['month_lock'] = month
    elif target is not None and phase_eligible and (
            credited >= starting*target if evaluation_target is None else evaluation_target):
        if snapshot['positions']:
            flatten('EVALUATION_TARGET')
        elif evaluation_target is not None and (snapshot['settlement_complete'] is not True
                                                or credited < starting*target):
            reason = 'WAIT_FOR_TARGET_SETTLEMENT'
        elif not state['stage_review']:
            emit('STAGE_REVIEW',target=target)
            state['stage_review'] = True
    elif at >= boundary+5 and boundary > state['last_signal_at'] and request.get('market'):
        quality = quality_filter(profile) if stage != 'FUNDED' else 'baseline_adx22'
        candidates, trails, btc = confirmed_signals(request['market'],boundary,c6_quality=quality)
        state['last_signal_at'] = boundary
        existing = {p['symbol'] for p in snapshot['positions']}
        for p in snapshot['positions']:
            if (boundary%(4*HOUR)==0 and p.get('strategy') == DONCHIAN
                    and p.get('tp1_filled') is True):
                width = trails[p['symbol']].get(boundary//(4*HOUR)*(4*HOUR))
                side = 1 if p['side']=='long' else -1
                current, entry, extreme = (number(p[k],1e-12) for k in ('stop_loss','entry_price','favorable_price'))
                stop = side*max(side*entry,side*(extreme-side*2.2*width)) if width else entry
                if side*(stop-current)>0:
                    reference = live_quote(request,p['symbol'],at)['reference']
                    if side*(reference-stop)<=0:
                        emit('CLOSE',symbol=p['symbol'],venue_symbol=p['venue_symbol'],
                             position_id=p['position_id'],side=p['side'],quantity=p['quantity'],
                             reduce_only=True,reason='RUNNER_STOP_CROSSED')
                    else:
                        emit('REPLACE_STOP',symbol=p['symbol'],venue_symbol=p['venue_symbol'],
                             position_id=p['position_id'],side=p['side'],quantity=p['quantity'],stop_loss=stop)
        if entry_eligible and snapshot.get('provider_entries_allowed',True) and state['day_lock'] != day_open and state['month_lock'] != month and at >= state['resume_at']:
            gross_exposure = number(snapshot['gross_notional'],0)
            for s in candidates:
                if not slot_allows(profile,s.symbol,existing) or (
                        s.symbol!='BTCUSDT' and s.side*(btc['c']/btc['o']-1)<-.02-1e-12):
                    continue
                if s.symbol in request.get('blocked_entry_symbols',()):
                    continue
                quote = live_quote(request,s.symbol,at)
                mapping = identifier(quote['venue_symbol'])
                reference = number(quote['reference'],1e-12)
                fill = reference*(1+s.side*SLIP)
                stop = fill-s.side*s.stop if s.fill_relative else s.stop
                stop_fill = stop*(1-s.side*SLIP)
                risk_distance = s.side*(fill-stop_fill)+TAKER*(fill+stop_fill)
                if stop <= 0 or s.side*(fill-stop) <= 0:
                    continue
                quantity = min(equity*risk/risk_distance,(10*equity-gross_exposure)/fill)
                if quantity <= 0:
                    continue
                runner = s.engine==DONCHIAN
                emit('ENTRY', symbol=s.symbol, venue_symbol=mapping, side='long' if s.side>0 else 'short',
                     strategy=s.engine, candle_closed_at=boundary, reference=reference, estimated_fill=fill,
                     quantity=quantity, risk_fraction=risk, stop_loss=stop,
                     **({'eval_pnl_pct':pnl,'evaluation_tier':evaluation_tier(pnl,profile)} if pnl is not None else {}),
                     exit_policy=dict(target_r=1.5 if runner else 1.35,target_fraction=.5 if runner else 1.,
                                      breakeven_after_tp1=runner,trail_atr_multiple=2.2 if runner else None))
                existing.add(s.symbol)
                gross_exposure += quantity*fill
    state['as_of'], state['last_snapshot_hash'] = at, digest
    state['pending_ids'] = sorted(pending | {o['id'] for o in orders})
    result = dict(revision=state['revision'],firm_profile=state['firm_profile'],account_stage=stage,
                  mode='DEMO_PREVIEW', block_reason=reason, risk_fraction=risk,
                  resume_at=state['resume_at'],closed_sequence=state['closed_sequence'],orders=orders)
    if pnl is not None:
        result.update(eval_pnl_pct=pnl,evaluation_tier=evaluation_tier(pnl,profile),evaluation_defense=state['eval_defense'])
    state['last_result'] = result
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state', required=True, type=Path)
    parser.add_argument('command', choices=('profiles','status','select','plan','evaluation'))
    args = parser.parse_args()
    with exclusive(args.state):
        state = read_state(args.state)
        if args.command == 'profiles':
            result = load_profiles()
        elif args.command == 'evaluation':
            from crypto_prop_evaluation import evaluate
            state, result = evaluate(state, json.load(sys.stdin), int(time()))
            save_atomic(args.state,state)
        elif state and state.get('kind') == 'CFT_DEMO_EVALUATION':
            if args.command != 'status':
                raise ValueError('Use the evaluation command for this challenge state')
            result = state['result']
        elif args.command == 'status':
            fields = ('revision','firm_profile','account_stage','account_id','closed_sequence','pending_ids','resume_at')
            result = {key:state[key] for key in fields} if state else {}
        else:
            payload = json.load(sys.stdin)
            if args.command == 'select':
                state = select_profile(state,payload,int(time()))
                result = {'revision':state['revision'],'firm_profile':state['firm_profile'],
                          'account_stage':state['account_stage']}
            else:
                result = plan(state,payload,int(time()))
            save_atomic(args.state,state)
    print(json.dumps(result,allow_nan=False,separators=(',',':')))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError) as error:
        sys.exit(str(error))
