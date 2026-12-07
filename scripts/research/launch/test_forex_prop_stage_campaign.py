from datetime import date, timedelta
from unittest import TestCase

from forex_prop_stage_campaign import Account, CAPITAL, DAY_CAP, Tape, timestamp
from forex_prop_stage_entries import Order, Quote


START = date(2026, 4, 1)
END = date(2026, 5, 1)
AT = timestamp(START)+420
GOLD = Quote((1999.9,2001,1998,2000),(2000,2001.1,1998.1,2000.1),50)
ORDER = Order('XAUUSD',1,1990.,None,AT+5,'CONTROL')


def make_account(mode='PHASE_1', target=.10, tape=None, offers=None, gates=None):
    account = Account(START,END,mode,target,tape or Tape({}),offers or {},gates or {})
    account.current_day = account.firm_day = START
    account.at = AT
    return account


class StageCampaignTest(TestCase):
    def test_stage_geometry_and_allocation(self):
        for mode,risk,target,threshold in (
                ('PHASE_1',.0125,2.2,1.5),('PHASE_2',.01,2,1.3),
                ('FUNDED',.005,1.8,None),('INSTANT',.0045,1.5,None)):
            with self.subTest(mode=mode):
                account = make_account(mode)
                self.assertTrue(account.try_order(ORDER,GOLD,.0065,CAPITAL))
                position = account.positions['XAUUSD']
                distance = position.entry-position.stop
                self.assertGreaterEqual(position.target+1e-7,position.entry+target*distance)
                self.assertLess(position.target-(position.entry+target*distance),.010001)
                self.assertLessEqual(position.initial_risk,CAPITAL*.65*risk)
                self.assertGreater(position.initial_risk,CAPITAL*.65*risk-12)
                self.assertEqual(position.break_even,position.entry+threshold*distance if threshold else None)

    def test_break_even_waits_for_threshold_and_books_costs(self):
        account = make_account()
        account.try_order(ORDER,GOLD,.0065,CAPITAL)
        position = account.positions['XAUUSD']
        high = position.break_even
        for observed in (high-.10,high+.10):
            account.process_position('XAUUSD',Quote((2005,observed,2002,2005),GOLD.ask,40),.0065)
            self.assertEqual(position.stop,position.entry if observed>=high else 1990)
        account.process_position('XAUUSD',Quote((2005,2007,1999,2003),GOLD.ask,40),.0065)
        self.assertEqual(account.trades[0]['reason'],'BREAK_EVEN')
        self.assertLess(account.trades[0]['net'],0)

    def test_evaluation_minimum_days_then_reset_and_fund(self):
        account = make_account(target=.08)
        account.balance = CAPITAL*1.08
        account.entry_days = {START+timedelta(days=i) for i in range(4)}
        account.advance({},.0065)
        self.assertEqual(account.stage,'PHASE_1')
        account.entry_days.add(START+timedelta(days=4))
        account.advance({},.0065)
        self.assertEqual(account.stage,'PHASE_2')
        self.assertEqual(account.balance,CAPITAL)
        self.assertEqual(account.ready_at,AT+1445)
        self.assertFalse(account.entry_days)
        account.at = account.ready_at
        account.balance = CAPITAL*1.05
        account.entry_days = {START+timedelta(days=i) for i in range(5,10)}
        account.advance({},.0065)
        self.assertEqual(account.stage,'FUNDED')
        self.assertEqual(account.balance,CAPITAL)

    def test_resting_limit_expires_and_checks_regime_at_fill(self):
        order = Order('XAUUSD',1,1990.,1999.,AT+10,'IMPULSE')
        crosses = Quote((2001,2004,1998,2000),(2001.1,2004.1,1998.1,2000.1),40)
        idle = Quote((2001,2004,1999.5,2000),(2001.1,2004.1,1999.6,2000.1),40)
        tape = Tape({'XAUUSD':{AT:idle,AT+5:crosses,AT+10:crosses},'USDJPY':{
            AT:Quote((150,151,149,150),(150.01,151.01,149.01,150.01),30)}})
        account = make_account(tape=tape,offers={AT:[order]},gates={'XAUUSD':{AT,AT+10}})
        account.run()
        self.assertFalse(account.entries)
        self.assertEqual(account.counters['expired_impulse'],1)

    def test_instant_daily_profit_budget_reserves_outstanding_target(self):
        account = make_account('INSTANT')
        account.utc_net[START] = DAY_CAP-.01
        account.try_order(ORDER,GOLD,.0065,CAPITAL)
        self.assertFalse(account.positions)
        self.assertEqual(account.counters['lot_or_daily_budget_rejection'],1)

    def test_instant_withdrawal_waits_for_both_consistency_and_headroom(self):
        today = START+timedelta(days=16)
        account = make_account('INSTANT')
        account.current_day = account.firm_day = today
        account.at = timestamp(today)+600
        account.first_reward_trade = AT
        account.summary['trading_net'] = 1250
        account.balance = account.peak = 26250
        account.cycles = {today-timedelta(days=i): amount for i,amount in enumerate((400,250,200,200,200))}
        self.assertTrue(account.lock_and_request({},.0065,3))
        self.assertFalse(account.payouts)
        self.assertEqual(account.counters['best_day_blocked_bars'],1)
        account.cycles = {today-timedelta(days=i): 250 for i in range(5)}
        account.peak = 27000
        self.assertTrue(account.lock_and_request({},.0065,3))
        self.assertEqual(account.counters['trailing_cushion_blocked_bars'],1)
        account.peak = 26250
        account.daily_start = 26000
        self.assertTrue(account.lock_and_request({},.0065,3))
        self.assertEqual(account.counters['payout_daily_floor_blocked_bars'],1)
        account.daily_start = CAPITAL
        self.assertTrue(account.lock_and_request({},.0065,3))
        self.assertEqual(account.payouts[0]['cash'],1125)
        self.assertEqual(account.balance,CAPITAL)
        self.assertEqual(account.peak,26250)

    def test_funded_lock_flattens_and_stays_paused_until_claim(self):
        account = make_account('FUNDED')
        account.try_order(ORDER,GOLD,.0065,CAPITAL)
        account.book(1264.)
        self.assertTrue(account.lock_and_request({'XAUUSD':GOLD},.0065,3))
        self.assertFalse(account.positions)
        self.assertFalse(account.payouts)
        account.current_day = account.firm_day = START+timedelta(days=15)
        account.at = timestamp(account.current_day)
        self.assertTrue(account.lock_and_request({},.0065,3))
        self.assertEqual(len(account.payouts),1)
        self.assertEqual(account.balance,CAPITAL)
