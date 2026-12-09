"""Causal entries, account protection, qualification and payout bookkeeping."""
import unittest

import numpy as np

from hyro_instant_data import DAY, FIRST
from hyro_instant_replay import Account, CAPITAL, MAX_NOTIONAL, Policy, series_drawdown_stats
from hyro_instant_signals import Signal, retest_entries, rollup


class HyroInstantTests(unittest.TestCase):
    def account(self, policy=None):
        a = Account({}, {}, policy or Policy(('I1','I2'),.0065))
        a.begin_day(0)
        return a

    def test_closed_trade_qualifies_on_gross_price_move_and_counts_once(self):
        a = self.account()
        s = Signal('BTCUSDT','I1',1,2.)
        a.enter(s,100.,0)
        a.close(101.6,1,'TP1',.75)
        self.assertEqual(a.qualifying_days,0)
        a.close(101.6,1,'TP2')
        self.assertTrue(a.trades[-1]['qualifying_trade'])
        self.assertEqual(a.qualifying_days,1)
        a.enter(s,100.,2)
        a.close(98.,3,'STOP')
        self.assertTrue(a.trades[-1]['qualifying_trade'])
        self.assertEqual(a.qualifying_days,1)
        a.begin_day(1)
        a.enter(s,100.,96)
        a.close(100.75,97,'UTC_23')
        self.assertFalse(a.trades[-1]['qualifying_trade'])
        self.assertEqual(a.qualifying_days,1)

    def test_payout_requires_three_days_and_books_split_and_reset_separately(self):
        a = self.account()
        a.balance = CAPITAL+1600.
        a.qualifying_days = 2
        a.harvest(1)
        self.assertEqual(len(a.payouts),0)
        a.qualifying_days = 3
        a.harvest(2)
        self.assertEqual(a.payouts[0]['gross'],1250.)
        self.assertEqual(a.payouts[0]['cash'],1000.)
        self.assertEqual(a.reset_forfeit,350.)
        self.assertEqual(a.balance,CAPITAL)
        self.assertEqual(a.balance-a.day_open,1600.)
        a.harvest(3)
        self.assertEqual(len(a.payouts),1)

    def test_marked_daily_loss_uses_fixed_initial_capital(self):
        a = self.account()
        a.day_open = 25_200.
        a.limits(24_450.,1)
        self.assertIsNone(a.failure)
        a.limits(24_449.98,2)
        self.assertEqual(a.failure,'DAILY_3')

    def test_stop_risk_includes_costs_and_caps_notional(self):
        a = self.account()
        a.enter(Signal('BTCUSDT','I1',1,2.),100.,0)
        self.assertAlmostEqual(a.position.planned_risk,CAPITAL*.0065)
        a.close(a.position.stop,1,'STOP')
        self.assertAlmostEqual(a.trades[-1]['net'],-CAPITAL*.0065)
        a.enter(Signal('BTCUSDT','I1',1,.02),100.,2)
        self.assertAlmostEqual(a.position.notional,MAX_NOTIONAL)

    def test_daily_guard_liquidates_and_locks(self):
        a = self.account()
        a.balance -= 310
        a.enter(Signal('BTCUSDT','I1',1,2.),100.,0)
        a.segment(100.,98.,100.,98.,1)
        self.assertTrue(a.locked)
        self.assertIsNone(a.position)
        self.assertEqual(a.trades[-1]['reason'],'DAILY_GUARD')
        self.assertIsNone(a.failure)

    def test_daily_profit_lock_checks_liquidation_after_costs(self):
        a = self.account()
        a.balance += 290
        a.enter(Signal('BTCUSDT','I1',1,2.),100.,1)
        a.segment(100.,100.3,100.,100.3,1)
        self.assertIsNotNone(a.position)
        a.segment(100.3,100.6,100.3,100.6,1)
        self.assertTrue(a.locked)
        self.assertEqual(a.trades[-1]['reason'],'DAILY_LOCK')
        self.assertAlmostEqual(a.balance,25300.)

    def test_two_excess_position_losses_end_account_across_days(self):
        a = self.account()
        signal = Signal('BTCUSDT','I1',1,2.)
        a.enter(signal,100.,1)
        a.close(92.,1,'OPEN_GAP_STOP')
        self.assertEqual(a.warnings,1)
        self.assertIsNone(a.failure)
        a.begin_day(1)
        a.enter(signal,100.,97)
        a.close(92.,97,'OPEN_GAP_STOP')
        self.assertEqual(a.warnings,2)
        self.assertEqual(a.failure,'SECOND_TRADE_2')

    def test_same_bar_adverse_path_reaches_stop_before_target(self):
        a = self.account()
        quotes = np.array([[100,104,97,100,1], [100,104,97,100,1]])
        a.data = {'BTCUSDT':(quotes,quotes,{})}
        a.enter(Signal('BTCUSDT','I1',1,2.),100.,0)
        a.scan_position(0)
        self.assertEqual(a.trades[-1]['reason'],'STOP')
        self.assertFalse(a.trades[-1]['tp1'])
        b = self.account(Policy(('I1',),.0065,adverse_first=False))
        b.data = a.data
        b.enter(Signal('BTCUSDT','I1',1,2.),100.,0)
        b.scan_position(0)
        self.assertEqual(b.trades[-1]['reason'],'TP2')
        self.assertTrue(b.trades[-1]['tp1'])

    def test_23_utc_expiry_and_trade_inactivity(self):
        prices = np.tile([100.,100.,100.,100.,1.],(96,1))
        data = {'BTCUSDT':(prices,prices,{})}
        signals = {88:[Signal('BTCUSDT','I1',1,2.)],92:[Signal('BTCUSDT','I1',1,2.)]}
        run = Account(data,signals,Policy(('I1',),.005)).run(FIRST,FIRST+DAY)
        self.assertEqual(len(run['trades']),1)
        self.assertEqual(run['trades'][0]['exit_bar'],92)
        self.assertEqual(run['trades'][0]['reason'],'UTC_23')
        no_entries = self.account().run(FIRST,FIRST+31*DAY)
        self.assertEqual(no_entries['failure'],'INACTIVE_30')
        self.assertEqual(no_entries['survival_days'],30.)

    def test_15m_confirmation_enters_only_after_rejection_closes(self):
        prices = np.array([[100,101,99,100,1], [99.8,101,99.4,100.2,1],
                           [100.5,101,100,100.8,1], [100.8,101,100,100.2,1]])
        data = {'BTCUSDT':(prices,prices,{})}
        s = Signal('BTCUSDT','I1',1,2.)
        confirmed = retest_entries(data,{1:[s]})
        self.assertEqual(confirmed,{2:[s]})
        self.assertEqual(rollup(prices,4).tolist(),[[100.,101.,99.,100.2,4.]])

    def test_streak_statistics_count_realized_positions(self):
        trades = [dict(net=net,fees=0.,funding=0.) for net in (-2,-1,-2,-1,-3,4,-1,0,8)]
        stats = series_drawdown_stats(trades)
        self.assertEqual(stats['max_losing_streak'],5)
        self.assertEqual(stats['four_loss_episodes'],1)
        self.assertEqual(stats['wins'],2)
        self.assertEqual(stats['breakeven'],1)


if __name__=='__main__':
    unittest.main()
