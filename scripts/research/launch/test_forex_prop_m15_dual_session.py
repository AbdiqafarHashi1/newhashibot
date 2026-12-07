from datetime import date
from unittest import TestCase

from forex_prop_adaptive_entries import Order
from forex_prop_m15_dual_entries import (
    Bar, PULLBACK, SWEEP, find_sweeps, pullback, session,
)
from forex_prop_m15_dual_session import DualSessionAccount
from forex_prop_stage_campaign import CAPITAL, Tape, timestamp
from forex_prop_stage_entries import Quote

DAY=date(2026,4,1)
END=date(2026,5,1)
AT=timestamp(DAY)+420
GOLD=Quote((2000.,2002.,1999.5,2000.3),(2000.2,2002.2,1999.7,2000.5),50)
GBP=Quote((179.99,180.2,179.9,180.),(180.,180.21,179.91,180.01),30)
GOLD_ORDER=Order('XAUUSD',1,1990.,SWEEP)
GBP_ORDER=Order('GBPJPY',1,179.5,PULLBACK)


def account(stage='PHASE_1'):
    replay=DualSessionAccount(DAY,END,stage,.10,Tape({}),{})
    replay.current_day=replay.firm_day=DAY
    replay.at=AT
    return replay


def candle(at,ohlc=(100.,110.,90.,100.),atr=5.,ema20=101.,ema50=100.,rsi=45.):
    return Bar(at,ohlc,atr,ema20,ema50,rsi)


class M15DualSessionTest(TestCase):
    def test_sweep_recovers_original_level_and_keeps_wick_atr(self):
        history=[candle(AT-15*i) for i in range(16,0,-1)]
        sweep=candle(AT,(91.,94.,88.,89.9))
        long,=find_sweeps(sweep,history)
        self.assertFalse(long.reclaims(89.9))
        self.assertTrue(long.reclaims(90.1))
        self.assertAlmostEqual(long.order('XAUUSD').stop,86.25)
        self.assertFalse(find_sweeps(sweep,history[1:]))
        self.assertFalse(find_sweeps(sweep,[candle(AT-255),*history[1:]]))

    def test_ema_pullback_immediate_confirmation_and_short_symmetry(self):
        first=candle(AT-30,(101.,103.,96.,100.))
        prev=candle(AT-15,(102.,106.,99.,102.),rsi=45.)
        confirm=candle(AT,(103.,108.,102.,107.))
        order=pullback('XAUUSD',confirm,[first,prev])
        self.assertEqual((order.side,order.source,order.stop),(1,PULLBACK,94.25))
        self.assertIsNone(pullback('XAUUSD',confirm,[first,candle(AT-15,prev.ohlc,rsi=45.1)]))
        prev=candle(AT-15,(101.,104.,98.,100.),ema20=103.,ema50=106.,rsi=55.)
        confirm=candle(AT,(100.,101.,96.,97.),ema20=102.,ema50=106.)
        self.assertEqual(pullback('GBPJPY',confirm,[first,prev]).side,-1)

    def test_session_windows_and_capacity_across_symbols(self):
        self.assertEqual([session(x) for x in (419,420,630,631,749,750,990,991)],
                         [None,0,0,None,None,1,1,None])
        replay=account()
        self.assertTrue(replay.try_order(GOLD_ORDER,GOLD,.0065,CAPITAL))
        self.assertTrue(replay.try_order(GBP_ORDER,GBP,.0065,CAPITAL))
        self.assertEqual(len(replay.positions),2)
        replay.exit('XAUUSD',2001.,.0065,'TEST')
        self.assertFalse(replay.try_order(GOLD_ORDER,GOLD,.0065,replay.balance))
        replay.at=timestamp(DAY)+750
        self.assertTrue(replay.try_order(GOLD_ORDER,GOLD,.0065,replay.balance))
        self.assertFalse(replay.try_order(GBP_ORDER,GBP,.0065,replay.balance))

    def test_spread_floor_and_fixed_target_at_all_stages(self):
        for stage in ('PHASE_1','PHASE_2','FUNDED','INSTANT'):
            with self.subTest(stage=stage):
                replay=account(stage)
                order=Order('XAUUSD',1,2000.1,SWEEP)
                replay.try_order(order,GOLD,.0065,CAPITAL)
                p=replay.positions['XAUUSD']
                risk=p.entry-p.stop
                self.assertGreaterEqual(risk,2.5*(GOLD.ask[0]-GOLD.bid[0])-1e-7)
                self.assertGreaterEqual(p.target-p.entry,2.2*risk-1e-7)
                self.assertLess(p.target-p.entry-2.2*risk,.01001)
                self.assertEqual(p.break_even,p.entry+risk)
                self.assertEqual(replay.counters['spread_floor_widened_fills'],1)

    def test_time_exit_waits_until_18_30(self):
        replay=account('FUNDED')
        replay.try_order(GOLD_ORDER,GOLD,.0065,CAPITAL)
        replay.at=timestamp(DAY)+1105
        replay.opening_policy({'XAUUSD':GOLD},.0065)
        self.assertTrue(replay.positions)
        replay.at+=5
        replay.opening_policy({'XAUUSD':GOLD},.0065)
        self.assertFalse(replay.positions)
        self.assertEqual(replay.trades[-1]['reason'],'M15_18_30_UTC')

    def test_instant_target_precedes_farther_equity_cap(self):
        replay=account('INSTANT')
        replay.try_order(GOLD_ORDER,GOLD,.0065,CAPITAL)
        wide=Quote((2000.,2050.,1999.,2030.),(2000.2,2050.2,1999.2,2030.2),55)
        replay.process_position('XAUUSD',wide,.0065)
        self.assertEqual(replay.trades[-1]['reason'],'TARGET')
        self.assertFalse(replay.pause_for_profit())

    def test_instant_intrabar_cap_closes_sooner_if_nearer(self):
        replay=account('INSTANT')
        replay.balance+=230
        replay.try_order(GOLD_ORDER,GOLD,.0065,replay.balance)
        wide=Quote((2000.,2050.,1999.,2005.),(2000.2,2050.2,1999.2,2005.2),55)
        replay.process_position('XAUUSD',wide,.0065)
        self.assertEqual(replay.trades[-1]['reason'],'UTC_EQUITY_PROFIT_CAP')
        self.assertGreaterEqual(replay.balance,CAPITAL*1.0125-1e-7)
        self.assertTrue(replay.pause_for_profit())

    def test_joint_equity_mark_flattens_both_and_latches(self):
        replay=account('INSTANT')
        self.assertTrue(replay.try_order(GOLD_ORDER,GOLD,.0065,CAPITAL))
        self.assertTrue(replay.try_order(GBP_ORDER,GBP,.0065,CAPITAL))
        richer={'XAUUSD':Quote((2010.,2040.,2000.,2030.),(2010.2,2040.2,2000.2,2030.2),60),
                'GBPJPY':Quote((180.,180.7,179.9,180.5),(180.01,180.71,180.,180.51),50)}
        self.assertTrue(replay.profit_pause(richer,.0065,3))
        self.assertFalse(replay.positions)
        self.assertTrue(replay.pause_for_profit())
        self.assertTrue(all(t['reason']=='UTC_EQUITY_PROFIT_CAP' for t in replay.trades))
