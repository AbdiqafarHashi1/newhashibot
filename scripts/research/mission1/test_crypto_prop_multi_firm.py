from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import time
from unittest import TestCase
from unittest.mock import patch

from crypto_prop_2step_data import HOUR, epoch
from crypto_prop_2step_signals import DONCHIAN, FVG, Signal
from crypto_prop_profiles import (
    account_guard, closed_result, defense_state, evaluation_cap, evaluation_risk, evaluation_tier,
    load_profiles, selection, throttle,
)
from crypto_prop_ten_coin import SYMBOL_UNIVERSE

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'scripts/execution'))
import crypto_prop_admin as admin

NOW = epoch('2026-12-08')+2*HOUR+10
CFT = 'CFT_2STEP'
BRIGHT = 'BRIGHT_2STEP'
HYRO = 'HYRO_BYBIT_2STEP'
BREAKOUT = 'BREAKOUT_1STEP_MANUAL'


def snapshot(at=NOW, **updates):
    base = dict(environment='DEMO', account_id='test-account', as_of=at, positions=[],
                starting_balance=25000, balance=25000, equity=25000, day_open_balance=25000,
                day_open_at=at//86400*86400, booked_month_profit=0, pending_orders=0, closed_sequence=0,
                closed_since_cursor=[], credited_evaluation_profit=0, ack_ids=[], gross_notional=0)
    return {**base, **updates}


def select(stage='PHASE_1', profile=CFT, at=NOW, state=None, **updates):
    return admin.select_profile(state,dict(firm_profile=profile,account_stage=stage,
                                            expected_revision=state['revision'] if state else 0,
                                            snapshot=snapshot(at,**updates)),at)


def request(state, at=NOW, **updates):
    return dict(expected_revision=state['revision'],snapshot=snapshot(at,**updates))


class MultiFirmTest(TestCase):
    def test_profile_stages_and_effective_hyro_cap(self):
        profiles = load_profiles()
        self.assertEqual(len(profiles),4)
        self.assertEqual(evaluation_cap(profiles[HYRO],'PHASE_1'),.035)
        self.assertAlmostEqual(evaluation_cap(profiles[HYRO],'PHASE_2'),.02)
        self.assertIsNone(evaluation_cap(profiles[HYRO],'FUNDED'))
        with self.assertRaisesRegex(ValueError,'Unsupported'):
            selection(BREAKOUT,'PHASE_2')
        with self.assertRaisesRegex(ValueError,'Only DEMO'):
            select(environment='LIVE')

    def test_throttle_thresholds_and_stage_specific_cooldown(self):
        p = selection(CFT,'FUNDED')
        self.assertFalse(throttle(p,'FUNDED',False,24100,25000))
        self.assertTrue(throttle(p,'FUNDED',False,24099.99,25000))
        self.assertTrue(throttle(p,'FUNDED',True,24600,25000))
        self.assertFalse(throttle(p,'FUNDED',True,24600.01,25000))
        self.assertEqual(closed_result('PHASE_2',2,0,-10,NOW),(0,0))
        self.assertEqual(closed_result('FUNDED',2,0,-10,NOW),(0,NOW+48*HOUR))

    def test_equity_ramp_thresholds_per_profile_and_stage(self):
        for profile, stage, low, base, high, trigger in (
            (CFT,'PHASE_1',.0165,.0165,.022,.02),(CFT,'PHASE_2',.0145,.0145,.0195,.02),
            (HYRO,'PHASE_1',.0165,.0165,.022,.02),(HYRO,'PHASE_2',.0145,.0145,.0195,.02),
            (BRIGHT,'PHASE_1',.0134,.0134,.0172,.02),(BRIGHT,'PHASE_2',.012,.012,.0153,.02),
            (BREAKOUT,'PHASE_1',.004,.008,.011,.025),
        ):
            with self.subTest(profile=profile,stage=stage):
                rules = selection(profile,stage)
                self.assertEqual(evaluation_risk(rules,stage,-.030),low)
                self.assertEqual(evaluation_risk(rules,stage,-.02999),base)
                self.assertEqual(evaluation_risk(rules,stage,trigger-.00001),base)
                self.assertEqual(evaluation_risk(rules,stage,trigger),high)
        self.assertEqual(evaluation_tier(.025),'HOUSE_MONEY_SPRINT')
        self.assertTrue(defense_state(-.015,True))
        self.assertFalse(defense_state(-.01499,True))
        self.assertFalse(defense_state(-.02,False))

    def test_eval_defense_cooldown_persists_until_strict_equity_recovery(self):
        state = select(profile=BREAKOUT)
        losses = [dict(sequence=i,position_id=f'p-{i}',closed_at=NOW+i,net=-200) for i in (1,2,3)]
        result = admin.plan(state,request(state,NOW+4,equity=24250,day_open_balance=24500,
                                         closed_sequence=3,closed_since_cursor=losses),NOW+4)
        self.assertEqual(result['risk_fraction'],.004)
        self.assertEqual(result['resume_at'],NOW+3+48*HOUR)
        result = admin.plan(state,request(state,NOW+5,equity=24625,day_open_balance=24500,closed_sequence=3),NOW+5)
        self.assertEqual(result['risk_fraction'],.008)
        self.assertEqual(result['resume_at'],NOW+3+48*HOUR)
        result = admin.plan(state,request(state,NOW+6,equity=24625.01,day_open_balance=24500,closed_sequence=3),NOW+6)
        self.assertEqual(result['resume_at'],0)
        self.assertFalse(result['evaluation_defense'])

    def test_cft_promoted_sprint_uses_new_trigger_and_never_arms_eval_cooldown(self):
        state = select()
        losses = [dict(sequence=i,position_id=f'p-{i}',closed_at=NOW+i,net=-200) for i in (1,2,3)]
        result = admin.plan(state,request(state,NOW+4,equity=24250,closed_sequence=3,closed_since_cursor=losses),NOW+4)
        self.assertFalse(result['evaluation_defense'])
        self.assertEqual(result['resume_at'],0)
        self.assertEqual(result['risk_fraction'],.0165)
        result = admin.plan(state,request(state,NOW+5,equity=25500,closed_sequence=3),NOW+5)
        self.assertEqual(result['risk_fraction'],.022)
        self.assertEqual(result['evaluation_tier'],'HOUSE_MONEY_SPRINT')

    def test_bright_requires_provider_day_count_and_high_water_anchor(self):
        data = dict(provider_contract='BRIGHT_2STEP_CURRENT',day_open_equity=25000,provider_profitable_days=2)
        state = select(profile=BRIGHT,**data)
        req = request(state,balance=27000,equity=27000,**data)
        self.assertEqual(admin.plan(state,req,NOW)['orders'],[])
        result = admin.plan(state,request(state,NOW+1,balance=27000,equity=27000,
                                      **{**data,'provider_profitable_days':3}),NOW+1)
        self.assertEqual(result['orders'][0]['action'],'STAGE_REVIEW')
        profile = selection(BRIGHT,'PHASE_1')
        self.assertIsNone(account_guard(profile,'PHASE_1',25225.01,25000,26000))
        self.assertEqual(account_guard(profile,'PHASE_1',25225,25000,26000),'DAILY_GUARD')
        with self.assertRaisesRegex(ValueError,'verified current'):
            select(profile=BRIGHT,**{**data,'provider_contract':'older-plan'})

    def test_bright_payout_review_requires_14_day_cycle(self):
        data = dict(provider_contract='BRIGHT_2STEP_CURRENT',day_open_equity=25000)
        state = select('FUNDED',BRIGHT,**data)
        anchor = NOW-14*86400+1
        account = dict(balance=26001,equity=26001,provider_payout_cycle_first_trade_at=anchor,**data)
        self.assertEqual(admin.plan(state,request(state,**account),NOW)['orders'],[])
        result = admin.plan(state,request(state,NOW+1,**account),NOW+1)
        self.assertEqual(result['orders'][0]['action'],'PAYOUT_REVIEW')
        self.assertEqual(result['risk_fraction'],.0045)
        self.assertNotIn('evaluation_tier',result)

    def test_retired_profile_requires_reselection_without_dropping_funded_locks(self):
        state = select('FUNDED')
        state.update(firm_profile='CFT_BRIGHT_2STEP',resume_at=NOW+5,month_lock='2026-12')
        with self.assertRaisesRegex(ValueError,'retired profile'):
            admin.plan(state,request(state),NOW)
        migrated = select('FUNDED',CFT,at=NOW+1,state=state)
        self.assertEqual(migrated['resume_at'],NOW+5)
        self.assertEqual(migrated['month_lock'],'2026-12')

    def test_routing_beta_cap_and_idempotent_preview(self):
        candidates = [Signal('SOLUSDT',DONCHIAN,1,3.,True),
                      Signal('AVAXUSDT',FVG,1,96.),Signal('BTCUSDT',FVG,1,96.)]
        frame = (candidates,{},dict(o=100,c=100))
        for profile, expected, transport in ((CFT,2,'MT5_BRIDGE_DRAFT'),(HYRO,2,'BYBIT_API_DRAFT'),
                                              (BREAKOUT,1,'TELEGRAM_SIGNAL_DRAFT')):
            with self.subTest(profile=profile), patch.object(admin,'confirmed_signals',return_value=frame):
                state = select(profile=profile)
                req = request(state)
                req.update(market={'test':'data'},quotes={s.symbol:dict(venue_symbol=s.symbol,reference=100,observed_at=NOW)
                                                         for s in candidates})
                result = admin.plan(state,req,NOW)
                self.assertEqual(len(result['orders']),expected)
                self.assertTrue(all(o['transport']['kind']==transport and not o['dispatch_allowed'] for o in result['orders']))
                self.assertEqual([o['symbol'] for o in result['orders']],['SOLUSDT','BTCUSDT'][:expected])
                self.assertEqual(result['orders'][0]['exit_policy']['target_fraction'],.5)
                self.assertEqual(admin.plan(state,req,NOW),result)
                with self.assertRaisesRegex(ValueError,'Reconcile'):
                    select('FUNDED',profile=profile,at=NOW+1,state=state)
                next_state = select('FUNDED',profile=profile,at=NOW+1,state=state,
                                    ack_ids=[x['id'] for x in result['orders']])
                self.assertEqual(next_state['revision'],2)

    def test_daily_guard_closes_only_and_funded_tape_requires_no_gaps(self):
        state = select('PHASE_2',HYRO)
        position = dict(symbol='SOLUSDT',venue_symbol='SOLUSDT',position_id='position1',quantity=1,side='long')
        result = admin.plan(state,request(state,equity=25500,positions=[position]),NOW)
        self.assertEqual(result['block_reason'],'DAILY_PROFIT_CAP')
        self.assertEqual(result['orders'][0]['action'],'CLOSE')
        self.assertTrue(result['orders'][0]['transport']['reduceOnly'])
        state = select('FUNDED')
        events = [dict(sequence=i, position_id=f'deal-{i}',net=-15,closed_at=NOW+i) for i in (1,2,3)]
        result = admin.plan(state,request(state,NOW+4,closed_sequence=3,closed_since_cursor=events),NOW+4)
        self.assertEqual(result['resume_at'],NOW+3+48*HOUR)
        with self.assertRaisesRegex(ValueError,'every fully closed'):
            admin.plan(state,request(state,NOW+5,closed_sequence=5,closed_since_cursor=[]),NOW+5)

    def test_firm_switch_within_funded_keeps_guard_state(self):
        state = select('FUNDED')
        state['resume_at'] = NOW+48*HOUR
        state['month_lock'] = '2026-12'
        state['streak'] = 1
        state['closed_sequence'] = 3
        with self.assertRaisesRegex(ValueError,'closed-position events'):
            select('FUNDED',profile=HYRO,at=NOW+1,state=state)
        changed = select('FUNDED',profile=HYRO,at=NOW+1,state=state,closed_sequence=3)
        for key in ('resume_at','month_lock','streak','closed_sequence'):
            self.assertEqual(state[key],changed[key])
        self.assertEqual(changed['firm_profile'],HYRO)

    def test_static_lock_persists_and_old_revisions_cannot_plan(self):
        state = select()
        next_stage = select('PHASE_2',at=NOW+1,state=state)
        with self.assertRaisesRegex(ValueError,'revision changed'):
            admin.plan(next_stage,request(state,NOW+2),NOW+2)
        at_loss = request(next_stage,NOW+2,equity=22875)
        self.assertEqual(admin.plan(next_stage,at_loss,NOW+2)['block_reason'],'STATIC_GUARD')
        recovered = request(next_stage,NOW+3,equity=25000)
        self.assertEqual(admin.plan(next_stage,recovered,NOW+3)['block_reason'],'STATIC_GUARD')
        with self.assertRaisesRegex(ValueError,'Static lock'):
            select('FUNDED',at=NOW+4,state=next_stage)

    def test_harvest_awaits_fresh_flat_inventory(self):
        state = select('FUNDED')
        r = admin.plan(state,request(state,balance=26000,equity=26000),NOW)
        self.assertEqual(r['orders'][0]['action'],'PAYOUT_REVIEW')
        self.assertEqual(r['orders'][0]['gross_profit'],1000)
        same = request(state,NOW+1,balance=26000,equity=26000,ack_ids=[r['orders'][0]['id']])
        self.assertEqual(admin.plan(state,same,NOW+1)['orders'],[])
        with self.assertRaisesRegex(ValueError,'bound account'):
            admin.plan(state,request(state,NOW+2,starting_balance=30000),NOW+2)

    def test_confirmed_live_market_accepts_post_archive_dates_and_rejects_open_candle(self):
        boundary = NOW//HOUR*HOUR
        bars = [dict(t=boundary-(1800-i)*HOUR,o=100,h=101,l=99,c=100,v=100) for i in range(1800)]
        by_symbol={symbol:bars for symbol in SYMBOL_UNIVERSE}
        self.assertEqual(admin.confirmed_signals(by_symbol,boundary)[0],[])
        broken = {**by_symbol,'BTCUSDT':deepcopy(bars)}
        broken['BTCUSDT'][-1]['t'] = boundary
        with self.assertRaisesRegex(ValueError,'stale, open or noncontiguous'):
            admin.confirmed_signals(broken,boundary)

    def test_operator_cli_persists_selection_across_commands(self):
        with TemporaryDirectory() as folder:
            path = Path(folder)/'account.json'
            command = [sys.executable,str(ROOT/'scripts/execution/crypto_prop_admin.py'),'--state',str(path)]
            data = dict(firm_profile=CFT,account_stage='PHASE_1',expected_revision=0,snapshot=snapshot(int(time())))
            subprocess.run(command+['select'],input=json.dumps(data),text=True,check=True,capture_output=True)
            state = json.loads(subprocess.check_output(command+['status']))
            self.assertEqual(state['firm_profile'],CFT)
            self.assertEqual(path.stat().st_mode & 0o777,0o600)
