"""Stage policy shared by the multi-firm replay and operator preview."""
from pathlib import Path
import json

from crypto_prop_2step_data import HOUR
from crypto_prop_recovery import MAJORS
from crypto_prop_ten_coin import C6_QUALITY

REGISTRY = Path(__file__).resolve().parents[3]/'v2/execution/prop-multi/prop_firm_profiles.json'
PHASES = ('PHASE_1', 'PHASE_2')
ADAPTERS = {'MT5_BRIDGE', 'BYBIT_API', 'TELEGRAM_SIGNAL'}
DEFENSE_PNL = -.030
DEFENSE_RECOVERY = -.015
SPRINT_PNL = .025


def ratio(value, *, negative=False):
    if type(value) not in (int, float) or not (-1 < value < 0 if negative else 0 < value < 1):
        raise ValueError('Invalid profile ratio')
    return value


def load_profiles():
    profiles = json.loads(REGISTRY.read_text())
    if not profiles:
        raise ValueError('Empty multi-firm registry')
    for profile in profiles.values():
        if profile['adapter'] not in ADAPTERS or profile['max_concurrent'] not in (1, 2):
            raise ValueError('Invalid profile adapter or slots')
        targets = profile['eval_targets']
        if set(targets) not in ({'PHASE_1'}, set(PHASES)) or set(profile['risk_per_trade']) != {*targets, 'FUNDED'}:
            raise ValueError('Invalid evaluation stages')
        for value in (*targets.values(), *profile['risk_per_trade'].values(), *profile['payout_harvest'].values()):
            ratio(value)
        daily, static = (ratio(profile[key], negative=True) for key in ('daily_loss_guard', 'static_floor_guard'))
        t = profile['funded_throttle']
        trigger, recover = (ratio(t[key], negative=True) for key in ('trigger_dd', 'recover_dd'))
        if not static < trigger < recover < 0 or daily <= static:
            raise ValueError('Invalid loss or recovery floors')
        if ratio(t['reduced_risk']) >= profile['risk_per_trade']['FUNDED']:
            raise ValueError('Invalid reduced Funded size')
        for tier, ascending in (('defense_risk', False), ('sprint_risk', True)):
            settings = profile['evaluation_ramp'][tier]
            if set(settings) != set(targets):
                raise ValueError('Evaluation risk tiers must match the evaluation stages')
            for stage, value in settings.items():
                base = profile['risk_per_trade'][stage]
                if (ratio(value) > base if not ascending else ratio(value) < base):
                    raise ValueError('Evaluation risk tier on wrong side of baseline')
        ramp = profile['evaluation_ramp']
        ratio(ramp.get('sprint_trigger', SPRINT_PNL))
        if type(ramp.get('defense_enabled', True)) is not bool or quality_filter(profile) not in C6_QUALITY:
            raise ValueError('Invalid evaluation strategy option')
        if profile['daily_profit_cap_eval'] is not None:
            ratio(profile['daily_profit_cap_eval'])
    return profiles


def selection(profile_id, stage, profiles=None):
    profiles = load_profiles() if profiles is None else profiles
    if profile_id not in profiles or stage not in profiles[profile_id]['risk_per_trade']:
        raise ValueError('Unsupported firm profile or account stage')
    return profiles[profile_id]


def evaluation_cap(profile, stage):
    cap = profile['daily_profit_cap_eval']
    if stage not in profile['eval_targets'] or cap is None:
        return None
    if profile['adapter'] == 'BYBIT_API':
        return min(cap, .40*profile['eval_targets'][stage])
    return cap


def slot_allows(profile, symbol, symbols):
    return (
        len(symbols) < profile['max_concurrent']
        and symbol not in symbols
        and (symbol in MAJORS or all(s in MAJORS for s in symbols))
    )


def throttle(profile, stage, reduced, equity, capital, allow_recovery=True):
    if stage != 'FUNDED':
        return False
    levels = profile['funded_throttle']
    if reduced:
        return not (allow_recovery and equity > capital*(1+levels['recover_dd'])+1e-7)
    return equity < capital*(1+levels['trigger_dd'])-1e-7


def risk_fraction(profile, stage, reduced):
    if stage == 'FUNDED' and reduced:
        return profile['funded_throttle']['reduced_risk']
    return profile['risk_per_trade'][stage]


def evaluation_pnl(equity, stage_starting):
    return (equity-stage_starting)/stage_starting


def quality_filter(profile):
    return profile.get('c6_eval_quality_filter','baseline_adx22')


def evaluation_tier(pnl, profile=None):
    ramp = profile['evaluation_ramp'] if profile is not None else {}
    if pnl <= DEFENSE_PNL and ramp.get('defense_enabled',True):
        return 'DRAWDOWN_DEFENSE'
    if pnl >= ramp.get('sprint_trigger',SPRINT_PNL):
        return 'HOUSE_MONEY_SPRINT'
    return 'BASELINE'


def evaluation_risk(profile, stage, pnl):
    tier = evaluation_tier(pnl,profile)
    if tier == 'DRAWDOWN_DEFENSE':
        return profile['evaluation_ramp']['defense_risk'][stage]
    if tier == 'HOUSE_MONEY_SPRINT':
        return profile['evaluation_ramp']['sprint_risk'][stage]
    return profile['risk_per_trade'][stage]


def defense_state(pnl, armed):
    return pnl <= DEFENSE_PNL or (armed and pnl <= DEFENSE_RECOVERY)


def closed_result(stage, streak, resume_at, net, at, *, defense=False):
    if stage != 'FUNDED' and not defense:
        return 0, 0
    streak = streak+1 if net < -1e-7 else 0
    if streak < 3:
        return streak, resume_at
    return 0, max(at+48*HOUR, resume_at)


def harvest(profile, starting, balance, month_profit, month_end):
    key = 'month_end_min' if month_end else 'mid_month'
    gross = month_profit if month_end else balance-starting
    return gross if gross >= starting*profile['payout_harvest'][key]-1e-7 else None


def account_guard(profile, stage, equity, starting, day_open, *, fixed_daily=False):
    if equity <= starting*(1+profile['static_floor_guard']):
        return 'STATIC_GUARD'
    bright = bool(profile.get('provider_rules'))
    daily = profile['daily_loss_guard']
    loss_floor = day_open+starting*daily if bright or fixed_daily else day_open*(1+daily)
    if equity <= loss_floor:
        return 'DAILY_GUARD'
    cap = evaluation_cap(profile, stage)
    if cap is not None and equity >= day_open+starting*cap:
        return 'DAILY_PROFIT_CAP'
    return None
