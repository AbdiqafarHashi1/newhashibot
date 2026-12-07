from dataclasses import replace
from datetime import date, timedelta
from unittest import TestCase

from forex_prop_adaptive_entries import BREAKOUT, IndicatorBar, Order
from forex_prop_stage_campaign import CAPITAL, Tape, timestamp
from forex_prop_stage_entries import Quote
from forex_prop_xau_entries import fallback_orders, signal
from forex_prop_xau_runner import RunnerAccount

START=date(2026,4,1)
END=date(2026,5,1)
AT=timestamp(START)+420
XAU=Quote((1999.9,2001.,1998.,2000.),(2000.,2001.1,1998.1,2000.1),50)
GOLD_LONG=Order('XAUUSD',1,1990.,BREAKOUT,10.)
GBP_LONG=Order('GBPJPY',1,179.,BREAKOUT,.8)


def indicator(at=AT, close=104., atr=5., adx=20., ema50=100.):
    return IndicatorBar(at,(100.,106.,98.,close),atr,adx,50.,101.,ema50,None)


def account(stage, atr=None):
    runner=RunnerAccount(START,END,stage,.10,Tape({}),{},atr or {})
    runner.firm_day=runner.current_day=START
    runner.at=AT
    return runner


class XauRunnerTest(TestCase):
    def test_box_adx_and_ema_filter(self):
        m15,h1,h4,daily=indicator(),indicator(),indicator(),indicator(atr=10.)
        box=103.,98.5
        order=signal('XAUUSD',m15,h1,h4,daily,box)
        self.assertEqual((order.side,order.stop_cap,order.stop),(1,7.5,98.5))
        self.assertIsNone(signal('XAUUSD',m15,replace(h1,adx=19.99),h4,daily,box))
        self.assertIsNone(signal('XAUUSD',m15,h1,replace(h4,ema50=104.),daily,box))
        self.assertIsNone(signal('XAUUSD',m15,h1,h4,daily,(103.,98.6)))
        self.assertIsNone(signal('XAUUSD',m15,h1,h4,daily,(103.,88.9)))
        short=signal('XAUUSD',indicator(close=97.5),h1,h4,daily,box)
        self.assertEqual((short.side,short.stop),(-1,103.))

    def test_gbp_waits_until_gold_window_ends_and_needs_zero_gold_setups(self):
        end=timestamp(START)+840
        gold={end:GOLD_LONG}
        candidates={end-15:GBP_LONG,end:GBP_LONG,end+1440:GBP_LONG}
        self.assertEqual(fallback_orders(gold,candidates),{end+1440:GBP_LONG})

    def test_one_position_and_no_same_day_reentry_after_exit(self):
        runner=account('PHASE_1')
        self.assertTrue(runner.try_order(GOLD_LONG,XAU,.0065,CAPITAL))
        cross=Quote((179.99,180.2,179.9,180.),(180.,180.21,179.91,180.01),30)
        self.assertFalse(runner.try_order(GBP_LONG,cross,.0065,CAPITAL))
        runner.exit('XAUUSD',1990.,.0065,'STOP')
        self.assertFalse(runner.try_order(replace(GOLD_LONG,side=-1,stop=2010.),XAU,.0065,runner.balance))
        self.assertFalse(runner.try_order(GBP_LONG,cross,.0065,runner.balance))
        runner.current_day=START+timedelta(days=1)
        self.assertTrue(runner.try_order(GBP_LONG,cross,.0065,runner.balance))

    def test_other_engines_and_instruments_are_inadmissible(self):
        runner=account('PHASE_1')
        self.assertFalse(runner.try_order(replace(GOLD_LONG,source='RANGE_REVERSION'),XAU,.0065,CAPITAL))
        self.assertFalse(runner.try_order(replace(GOLD_LONG,symbol='EURUSD'),XAU,.0065,CAPITAL))
        self.assertFalse(runner.entries)

    def test_all_stages_uncapped_and_runner_uses_1_2_atr(self):
        for stage in ('PHASE_1','PHASE_2','FUNDED','INSTANT'):
            with self.subTest(stage=stage):
                runner=account(stage,{'XAUUSD':{AT+5:2.}})
                runner.try_order(GOLD_LONG,XAU,.0065,CAPITAL)
                p=runner.positions['XAUUSD']
                self.assertIsNone(p.target)
                runner.adjust_stop(p,p.entry+1.01*p.entry_distance)
                self.assertEqual(p.stop,p.entry)
                favorable=p.entry+1.6*p.entry_distance
                runner.adjust_stop(p,favorable)
                self.assertLess(abs(p.stop-(favorable-2.4)),.011)
                runner.at=timestamp(START)+1080
                runner.opening_policy({'XAUUSD':XAU},.0065)
                self.assertEqual(runner.trades[-1]['reason'],'BREAKOUT_18_UTC')

    def test_instant_cap_uses_open_equity_and_latches_intrabar_for_long_and_short(self):
        for order,prices in ((GOLD_LONG,Quote((1999.9,2050.,1998.,2020.),(2000.,2050.1,1998.1,2020.1),50)),
                             (replace(GOLD_LONG,side=-1,stop=2010.),
                              Quote((1999.9,2001.,1949.9,1970.),(2000.,2001.1,1950.,1970.1),50))):
            with self.subTest(side=order.side):
                runner=account('INSTANT')
                runner.try_order(order,XAU,.0065,CAPITAL)
                self.assertEqual(runner.balance,CAPITAL)
                runner.process_position('XAUUSD',prices,.0065)
                self.assertEqual(runner.trades[-1]['reason'],'UTC_EQUITY_PROFIT_CAP')
                self.assertGreaterEqual(runner.balance,CAPITAL*1.0135-1e-7)
                self.assertLess(runner.balance,CAPITAL*1.0135+.2)
                self.assertTrue(runner.pause_for_profit())
                runner.current_day=START+timedelta(days=1)
                self.assertFalse(runner.pause_for_profit())

    def test_stop_wins_if_m5_touches_both_stop_and_equity_cap(self):
        runner=account('INSTANT')
        runner.try_order(GOLD_LONG,XAU,.0065,CAPITAL)
        disputed=Quote((1999.9,2060.,1970.,2030.),(2000.,2060.1,1970.1,2030.1),50)
        runner.process_position('XAUUSD',disputed,.0065)
        self.assertEqual(runner.trades[-1]['reason'],'STOP')
        self.assertFalse(runner.pause_for_profit())

    def test_instant_threshold_and_half_buffer_at_4_75_percent(self):
        runner=account('INSTANT')
        runner.balance=CAPITAL*1.0474
        self.assertFalse(runner.should_lock(1000.))
        runner.balance=runner.peak=CAPITAL*1.0475
        today=START+timedelta(days=16)
        runner.current_day=runner.firm_day=today
        runner.at=timestamp(today)+720
        runner.first_reward_trade=AT
        runner.cycles={today-timedelta(days=i):237.5 for i in range(5)}
        self.assertTrue(runner.lock_and_request({},.0065,3))
        self.assertAlmostEqual(runner.payouts[0]['cash'],1068.75)
        self.assertAlmostEqual(runner.payouts[0]['remaining_trailing_headroom'],1312.5)
