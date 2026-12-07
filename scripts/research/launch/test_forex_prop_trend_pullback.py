from dataclasses import replace
from datetime import date
from unittest import TestCase

from forex_prop_adaptive_entries import Order
from forex_prop_stage_campaign import CAPITAL,Tape,timestamp
from forex_prop_stage_entries import Quote
from forex_prop_trend_pullback import TrendPullbackAccount
from forex_prop_trend_pullback_entries import Bar,SETUP,h1_gate,rejection

DAY=date(2026,4,1)
END=date(2026,5,1)
AT=timestamp(DAY)+420
GOLD=Quote((2000.,2002.,1999.5,2000.3),(2000.2,2002.2,1999.7,2000.5),50)
GOLD_ORDER=Order('XAUUSD',1,1990.,SETUP)


def account(stage='PHASE_1',atr=None):
    replay=TrendPullbackAccount(DAY,END,stage,.10,Tape({}),{},atr or {})
    replay.current_day=replay.firm_day=DAY
    replay.at=AT
    return replay


def candle(at,ohlc=(100.,106.,99.,104.),emas=(103.,100.,98.),atr=4.):
    return Bar(at,ohlc,*emas,atr)


class TrendPullbackTest(TestCase):
    def test_h1_slope_uses_exact_three_hour_lookback(self):
        series=[candle(AT-180+i*60,emas=(100.,98.,96.+i)) for i in range(4)]
        self.assertEqual(list(h1_gate(series))[-1],(AT,1))
        self.assertEqual(list(h1_gate([replace(series[0],at=AT-240),*series[1:]]))[-1],(AT,0))
        falling=[candle(AT-180+i*60,emas=(103.,107.,111.-i)) for i in range(4)]
        self.assertEqual(list(h1_gate(falling))[-1],(AT,-1))

    def test_rejection_body_pullback_and_symmetric_stop(self):
        history=[candle(AT-45+i*15,ohlc=(104.,106.,101.,102.)) for i in range(3)]
        current=candle(AT)
        long=rejection('XAUUSD',1,current,history)
        self.assertEqual((long.side,long.stop),(1,97.))
        self.assertIsNone(rejection('XAUUSD',1,replace(current,ohlc=(101.,106.,99.,104.)),history))
        self.assertIsNone(rejection('XAUUSD',1,current,[replace(p,ohlc=(104.,106.,101.,100.)) for p in history]))
        def reverse(b):
            o,h,l,c=b.ohlc
            return replace(b,ohlc=(220-o,220-l,220-h,220-c),
                           ema9=220-b.ema9,ema20=220-b.ema20,ema50=220-b.ema50)
        short=rejection('XAUUSD',-1,reverse(current),list(map(reverse,history)))
        self.assertEqual((short.side,short.stop),(-1,123.))

    def test_calendar_spread_floor_and_lot_split(self):
        replay=account()
        replay.current_day=date(2026,6,19)
        self.assertFalse(replay.try_order(GOLD_ORDER,GOLD,.0065,CAPITAL))
        replay.current_day=DAY
        replay.try_order(replace(GOLD_ORDER,stop=2000.25),GOLD,.0065,CAPITAL)
        p=replay.positions['XAUUSD']
        self.assertGreaterEqual(p.entry-p.stop,3*(GOLD.ask[0]-GOLD.bid[0])-1e-7)
        self.assertAlmostEqual(p.lots*50,round(p.lots*50))
        self.assertEqual(replay.size_lots(.01999),0)
        self.assertIsNone(p.target)
        self.assertIsNone(p.break_even)

    def test_exact_half_pnl_and_ratcheting_stop_with_single_trade_record(self):
        replay=account('FUNDED',{'XAUUSD':{AT+5:2.,AT+10:2.}})
        replay.try_order(GOLD_ORDER,GOLD,.0065,CAPITAL)
        p=replay.positions['XAUUSD']
        initial=p.lots
        risk=p.entry_distance
        gap=Quote((2000.0,2017.,1999.,2012.),(2000.2,2017.2,1999.2,2012.2),50)
        replay.process_position('XAUUSD',gap,.0065)
        self.assertEqual(p.lots,round(initial/2,2))
        self.assertLessEqual(p.stop,p.entry-.25*risk)
        self.assertAlmostEqual(replay.balance-CAPITAL,replay.partials['XAUUSD'].net)
        self.assertFalse(replay.trades)
        replay.at+=5
        replay.process_position('XAUUSD',gap,.0065)
        self.assertAlmostEqual(p.stop,2014.)
        replay.exit('XAUUSD',2014.,.0065,'STOP')
        t,=replay.trades
        self.assertEqual(t['lots'],initial)
        self.assertEqual(t['reason'],'RUNNER_STOP')
        self.assertAlmostEqual(t['partial_net']+t['runner_net'],t['net'])
        self.assertAlmostEqual(replay.balance-CAPITAL,t['net'])

    def test_known_open_partial_precedes_later_m5_stop(self):
        replay=account()
        replay.try_order(GOLD_ORDER,GOLD,.0065,CAPITAL)
        replay.at+=5
        opening=Quote((2016.,2018.,1980.,1990.),(2016.2,2018.2,1980.2,1990.2),50)
        replay.opening_policy({'XAUUSD':opening},.0065)
        self.assertIn('XAUUSD',replay.partials)
        replay.process_position('XAUUSD',opening,.0065)
        t,=replay.trades
        self.assertEqual(t['reason'],'RUNNER_STOP')
        self.assertIn('partial_net',t)

    def test_ambiguous_intrabar_stop_precedes_half(self):
        replay=account()
        replay.try_order(GOLD_ORDER,GOLD,.0065,CAPITAL)
        both=Quote((2000.,2018.,1980.,2000.),(2000.2,2018.2,1980.2,2000.2),50)
        replay.process_position('XAUUSD',both,.0065)
        self.assertFalse(replay.partials)
        t,=replay.trades
        self.assertEqual(t['reason'],'STOP')
        self.assertNotIn('partial_net',t)

    def test_earlier_instant_cap_takes_priority_over_partial(self):
        replay=account('INSTANT')
        replay.balance+=300
        replay.try_order(GOLD_ORDER,GOLD,.0065,replay.balance)
        wide=Quote((2000.,2050.,1999.,2020.),(2000.2,2050.2,1999.2,2020.2),50)
        replay.process_position('XAUUSD',wide,.0065)
        self.assertFalse(replay.partials)
        self.assertTrue(replay.pause_for_profit())
        self.assertEqual(replay.trades[-1]['reason'],'UTC_EQUITY_PROFIT_CAP')
