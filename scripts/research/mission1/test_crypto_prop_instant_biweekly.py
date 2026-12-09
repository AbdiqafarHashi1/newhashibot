"""Focused checks for Instant rules and payout accounting."""
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from crypto_prop_2step_campaign import CAPITAL, DAY
from crypto_prop_2step_signals import FVG, Signal
from crypto_prop_instant_biweekly import (
    MATCHED, CycleCampaign, Policy, payment_amount, replacement_run, review_schedule, trailing_floor,
)
from crypto_prop_profiles import selection


class InstantBiweeklyTests(unittest.TestCase):
    def campaign(self, policy):
        tape=SimpleNamespace(symbols=(),funding={},mark={})
        c=CycleCampaign(tape,{},{},0,50*DAY,'FUNDED',profile=selection('CFT_2STEP','FUNDED'),policy=policy)
        c.month='1970-01'
        c.day=0
        return c

    def test_requested_trail_ratchets_then_pins_at_initial_balance(self):
        self.assertEqual(trailing_floor(25_000,25_000),23_500)
        self.assertEqual(trailing_floor(25_000,26_000),24_440)
        self.assertEqual(trailing_floor(25_000,26_500),25_000)
        self.assertEqual(trailing_floor(25_000,30_000),25_000)

    def test_early_harvest_locks_without_paying_before_day_14(self):
        c=self.campaign(MATCHED['CFT-INSTANT-SPEC'])
        c.balance=CAPITAL+900
        c.payout({},'o',5*DAY)
        self.assertTrue(c.wait_locked)
        self.assertFalse(c.payouts)
        c.payout({},'o',13*DAY)
        self.assertFalse(c.payouts)
        c.payout({},'o',14*DAY)
        self.assertEqual(c.payouts[-1]['cash80'],720.)
        self.assertEqual(c.balance,CAPITAL)
        self.assertFalse(c.wait_locked)
        self.assertEqual(c.next_review,28*DAY)
        self.assertEqual(c.trailing_peak,CAPITAL+900)
        c.payout({},'o',14*DAY)
        self.assertEqual(len(c.payouts),1)

    def test_instant_profit_withdrawal_cannot_move_account_below_pinned_floor(self):
        self.assertEqual(payment_amount(600,600,25_600,25_000,500),600.)
        self.assertEqual(payment_amount(600,600,25_400,25_000,500),400.)
        self.assertEqual(payment_amount(400,600,25_600,25_000,500),0.)
        self.assertEqual(review_schedule(29*DAY,14*DAY),42*DAY)

    def test_hyro_public_daily_floor_uses_fixed_initial_capital(self):
        c=self.campaign(MATCHED['HYRO-INSTANT-PUBLIC'])
        c.day_open=25_750
        c.observe(25_000,DAY)
        self.assertIsNone(c.failure)
        c.observe(24_999.99,DAY)
        self.assertEqual(c.failure,'DAILY_LOSS')

    def test_strict_active_throttle_is_exact_060_below_minus_45pct(self):
        p=Policy('active',.01,'14d',.03,.05,headroom=False)
        c=self.campaign(p)
        signal=Signal('BTCUSDT',FVG,1,96.)
        c.entry_geometry=(signal,{'BTCUSDT':{'o':100.}},{})
        self.assertEqual(c.risk_fraction(23_875.),.01)
        self.assertEqual(c.risk_fraction(23_874.99),.006)
        self.assertEqual(c.risk_fraction(22_876.),.006)

    def test_public_hyro_trade_warning_aggregates_partial_closes(self):
        c=self.campaign(MATCHED['HYRO-INSTANT-PUBLIC'])
        from crypto_prop_2step_campaign import Position
        for _ in range(2):
            signal=Signal('BTCUSDT',FVG,1,90.)
            c.positions[signal.symbol]=Position(signal,0,100.,100.,90.,10.,113.,6.,5.,100.)
            c.exit(signal.symbol,94.,DAY,'RESEARCH_PARTIAL',fraction=.5)
            count=len(c.warning_outcomes)
            c.exit(signal.symbol,94.,DAY,'STOP')
            self.assertEqual(len(c.warning_outcomes),count+1)
        self.assertEqual(c.failure,'TRADE_LOSS_LIMIT')


    def test_replacement_budget_can_retry_a_failed_challenge(self):
        campaign_module='crypto_prop_instant_biweekly'
        initial=dict(terminated=True,failure_at=0)
        failed=SimpleNamespace(failure='STATIC_GUARD',failure_at=2*DAY,stage='PHASE_1',
                               phases=[],step=lambda _: None)
        passed=SimpleNamespace(failure=None,stage='FUNDED',step=lambda _: None,
                               phases=[{'passed_at':3*DAY},{'passed_at':4*DAY}])
        with patch(f'{campaign_module}.CONTEXT',(None,None,None,None)), \
             patch(f'{campaign_module}.CeilingCampaign',side_effect=[failed,passed]), \
             patch(f'{campaign_module}.series',return_value={'failure_at':None}):
            result=replacement_run('active',Policy('active',.01,'14d',.03,.05),initial)
        self.assertEqual(len(result['attempts']),2)
        self.assertEqual(result['attempts'][1]['start'],2*DAY+3600)
        self.assertEqual(result['attempts'][1]['funded_at'],4*DAY)
        self.assertEqual(result['segments'][1]['replacement_attempt'],2)


if __name__=='__main__':
    unittest.main()
