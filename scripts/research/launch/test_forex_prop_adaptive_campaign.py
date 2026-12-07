from datetime import date, timedelta
from unittest import TestCase

from forex_prop_adaptive_campaign import AdaptiveAccount, CAPITAL, UTC_LOSS, Tape, timestamp
from forex_prop_adaptive_entries import (
    BREAKOUT, PULLBACK, REVERSION, IndicatorBar, Order, boxes, breakout_order,
    pullback_order, reversion_order, trend,
)
from forex_prop_stage_entries import Quote

START = date(2026,4,1)
END = date(2026,5,1)
AT = timestamp(START)+420
PRICE = Quote((1999.9,2004.,1998.,2001.),(2000.,2004.1,1998.1,2001.1),50)


def bar(at, ohlc=(100.,105.,95.,103.), atr=5., adx=24., rsi=50., ema20=110., ema50=102., bands=(90.,110.)):
    return IndicatorBar(at,ohlc,atr,adx,rsi,ema20,ema50,bands)


def make_account(stage, atr=None):
    account=AdaptiveAccount(START,END,stage,.10,Tape({}),{},atr or {})
    account.firm_day=account.current_day=START
    account.at=AT
    return account


class AdaptivePropTest(TestCase):
    def test_adx_boundary_and_exact_box_minutes(self):
        self.assertIsNone(trend(None))
        self.assertFalse(trend(22.999))
        self.assertTrue(trend(23))
        anchor=timestamp(START)
        prices={anchor+minute: Quote((100.,high,90.,100.),(101.,high+1,91.,101.),5)
                for minute,high in ((0,107),(179,150),(180,108),(385,109),(390,111),(445,112),(450,170))}
        standard,close=boxes(prices,'EURUSD')
        sterling,sterling_close=boxes(prices,'GBPJPY')
        self.assertEqual((standard[anchor//1440][0],close),(150,390))
        self.assertEqual((sterling[anchor//1440][0],sterling_close),(112,450))

    def test_breakout_width_and_one_attempt_in_each_direction(self):
        attempted=set()
        m15=bar(AT,ohlc=(100.,106.,95.,104.))
        prior,h1,daily=bar(AT-15),bar(AT),bar(AT,atr=8.)
        self.assertIsNone(breakout_order('EURUSD',m15,prior,h1,daily,(103.,80.),attempted))
        order=breakout_order('EURUSD',m15,prior,h1,daily,(103.,98.),attempted)
        self.assertEqual((order.side,order.stop,order.stop_cap),(1,98.,9.))
        self.assertIsNone(breakout_order('EURUSD',m15,prior,h1,daily,(103.,98.),attempted))
        downswing=bar(AT+15,ohlc=(100.,101.,94.,96.))
        self.assertEqual(breakout_order('EURUSD',downswing,prior,h1,daily,(103.,98.),attempted).side,-1)

    def test_pullback_and_reversion_require_immediate_confirmation(self):
        prior=bar(AT-60,rsi=29.)
        confirmation=bar(AT,ohlc=(102.,111.,100.,109.))
        sequence=[bar(AT-i*60) for i in (4,3,2)]+[prior,confirmation]
        p=pullback_order('EURUSD',confirmation,prior,bar(AT),sequence)
        self.assertEqual((p.source,p.side,p.stop),(PULLBACK,1,92.5))
        self.assertIsNone(pullback_order('EURUSD',confirmation,bar(AT-120,rsi=29.),bar(AT),sequence))
        prior=bar(AT-15,ohlc=(95.,96.,85.,88.),rsi=19.)
        confirm=bar(AT,ohlc=(89.,99.,87.,95.))
        rv=reversion_order('GBPJPY',confirm,prior)
        self.assertEqual((rv.source,rv.side,rv.stop),(REVERSION,1,82.))
        self.assertIsNone(reversion_order('GBPJPY',confirm,bar(AT-30,ohlc=prior.ohlc,rsi=19.)))

    def test_runner_stop_cap_break_even_trail_and_utc_exit(self):
        account=make_account('PHASE_1',{'XAUUSD':{AT+5:2.}})
        order=Order('XAUUSD',1,1980.,BREAKOUT,10.)
        account.try_order(order,PRICE,.0065,CAPITAL)
        p=account.positions['XAUUSD']
        self.assertIsNone(p.target)
        self.assertLessEqual(p.entry-p.stop,10.000001)
        account.adjust_stop(p,p.entry+1.1*p.entry_distance)
        self.assertEqual(p.stop,p.entry)
        account.adjust_stop(p,p.entry+1.6*p.entry_distance)
        ratchet=p.stop
        self.assertGreater(ratchet,p.entry)
        account.adjust_stop(p,p.entry+1.2*p.entry_distance)
        self.assertEqual(p.stop,ratchet)
        account.utc_guard_day=START
        account.at=timestamp(START)+1080
        account.opening_policy({'XAUUSD':PRICE},.0065)
        self.assertFalse(account.positions)
        self.assertEqual(account.trades[-1]['reason'],'BREAKOUT_18_UTC')

    def test_intraday_loss_pause_survives_a_quote_gap_until_liquidation(self):
        account=make_account('PHASE_1')
        account.try_order(Order('XAUUSD',1,1990.,REVERSION),PRICE,.0065,CAPITAL)
        self.assertTrue(account.daily_policy({},.0065,3,CAPITAL-UTC_LOSS))
        self.assertTrue(account.positions)
        account.current_day=account.firm_day=START+timedelta(days=1)
        self.assertTrue(account.daily_policy({'XAUUSD':PRICE},.0065,0,CAPITAL))
        self.assertFalse(account.positions)
        self.assertEqual(account.trades[-1]['reason'],'UTC_LOSS_BREAKER')
        self.assertFalse(account.daily_policy({},.0065,0,CAPITAL))

    def test_instant_cap_latches_and_next_day_releases(self):
        account=make_account('INSTANT')
        account.utc_net[START]=262.5
        self.assertTrue(account.pause_for_profit())
        account.utc_net[START]=250.
        self.assertTrue(account.pause_for_profit())
        account.current_day=START+timedelta(days=1)
        self.assertFalse(account.pause_for_profit())

    def test_instant_reward_cycle_requires_more_than_half_trailing_room(self):
        account=make_account('INSTANT')
        today=START+timedelta(days=16)
        account.at=timestamp(today)+720
        account.current_day=account.firm_day=today
        account.first_reward_trade=AT
        account.balance=CAPITAL*1.046
        account.peak=CAPITAL*1.05
        account.cycles={today-timedelta(days=i):230. for i in range(5)}
        self.assertTrue(account.lock_and_request({},.0065,3))
        self.assertFalse(account.payouts)
        self.assertEqual(account.counters['trailing_cushion_blocked_bars'],1)
        account.peak=account.balance
        self.assertTrue(account.lock_and_request({},.0065,3))
        self.assertAlmostEqual(account.payouts[0]['cash'],1035.)
        self.assertAlmostEqual(account.payouts[0]['remaining_trailing_headroom'],1350.)
