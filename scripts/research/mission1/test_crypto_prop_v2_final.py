"""Verify the first debit transition and the evaluation guard boundary."""
from types import SimpleNamespace
import unittest

from crypto_prop_2step_campaign import CAPITAL, DAY
from crypto_prop_2step_signals import FVG, Signal
from crypto_prop_profiles import selection
from crypto_prop_v2_final import FIRST_MIN, FUNDED, FinalCampaign, FinalTier, daily_trigger


class FinalCampaignTests(unittest.TestCase):
    def campaign(self, tier):
        return FinalCampaign(SimpleNamespace(symbols=(), funding={}, mark={}),{},{},0,60*DAY,'FUNDED',
                             profile=selection('CFT_2STEP','FUNDED'),lifecycle=FUNDED,
                             stress={},extension={},tier=tier,minutes={})

    def test_guard_is_inclusive_and_anchors_to_provider_balance(self):
        self.assertTrue(daily_trigger(24_125.,25_000.))
        self.assertFalse(daily_trigger(24_125.01,25_000.))
        self.assertFalse(daily_trigger(24_125.,24_000.))

    def test_requested_tier_changes_only_after_a_completed_debit(self):
        c=self.campaign(FinalTier(ignition=.0085,first_wait_days=14,recovered_risk=.0038))
        c._entry_context=(Signal('BTCUSDT',FVG,1,96.),{'BTCUSDT': {'o':100.}})
        self.assertEqual(c.risk_fraction(CAPITAL),.0085)
        self.assertEqual(c.cycle_target(),562.5)
        self.assertEqual(c.cycle_minimum_debit(),FIRST_MIN)
        self.assertFalse(c.cycle_eligible(13*DAY))
        self.assertTrue(c.cycle_eligible(14*DAY))
        c.month='1970-01'
        c.at=14*DAY
        c.book(562.5,'price_pnl')
        c.payout({},'o',c.at)
        self.assertEqual(len(c.payouts),1)
        self.assertEqual(c.payouts[0]['gross'],506.25)
        self.assertEqual(c.risk_fraction(CAPITAL),.0055)
        c.reduced=True
        self.assertEqual(c.risk_fraction(24_000.),.0038)
        self.assertEqual(c.cycle_target(),500.)
        self.assertFalse(c.cycle_eligible(28*DAY))
        self.assertTrue(c.cycle_eligible(44*DAY))

    def test_protected_fallback_stays_at_025_and_requires_cft_wait(self):
        c=self.campaign(FinalTier(ignition=.0085))
        self.assertFalse(c.cycle_eligible(14*DAY))
        self.assertTrue(c.cycle_eligible(30*DAY))
        c._entry_context=(Signal('BTCUSDT',FVG,1,96.),{'BTCUSDT': {'o':100.}})
        c.payouts.append({'at':30*DAY})
        c.reduced=True
        self.assertEqual(c.risk_fraction(24_000.),.0025)


if __name__=='__main__':
    unittest.main()
