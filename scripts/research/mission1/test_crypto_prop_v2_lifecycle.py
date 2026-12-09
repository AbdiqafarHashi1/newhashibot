"""Focused checks for trade admission and payout-cycle accounting."""
import unittest
from types import SimpleNamespace

from crypto_prop_2step_campaign import CAPITAL, DAY
from crypto_prop_profiles import selection
from crypto_prop_v2_lifecycle import (
    F_CYCLE, LifecycleCampaign, breakout_extension, eligible, gross_cycle_debit, max_incremental_risk,
)


class LifecycleTests(unittest.TestCase):
    def test_breakout_uses_prior_channel_symmetrically(self):
        previous = [{'h': 105., 'l': 95.}]*55
        self.assertEqual(breakout_extension({'c': 106.}, previous, 2., 1), .5)
        self.assertEqual(breakout_extension({'c': 94.}, previous, 2., -1), .5)
        self.assertIsNone(breakout_extension({'c': 106.}, previous[:-1], 2., 1))
        self.assertIsNone(breakout_extension({'c': 106.}, previous, 0., 1))

    def test_stop_budget_counts_existing_liability_and_never_adds_risk(self):
        self.assertEqual(max_incremental_risk(600., 250., 400.), 350.)
        self.assertEqual(max_incremental_risk(600., 900., 400.), 0.)
        self.assertEqual(max_incremental_risk(600., 25., 400.), 400.)

    def test_booked_and_liquidation_profit_are_both_required(self):
        self.assertEqual(gross_cycle_debit(320.,300.,25320.,23250.,312.5,.25),0.)
        self.assertEqual(gross_cycle_debit(300.,320.,25320.,23250.,312.5,.25),0.)
        self.assertEqual(gross_cycle_debit(380.,350.,25350.,23250.,312.5,.25),262.5)
        self.assertEqual(gross_cycle_debit(380.,350.,23450.,23250.,312.5,.25),200.)
        self.assertEqual(gross_cycle_debit(380.,350.,23370.,23250.,312.5,.25),0.)

    def test_calendar_and_distinct_entry_days_are_alternative_gates(self):
        self.assertFalse(eligible(29*DAY,0,set(range(14))))
        self.assertTrue(eligible(29*DAY,0,set(range(15))))
        self.assertTrue(eligible(30*DAY,0,set()))

    def test_eligible_payment_preserves_retained_profit_and_resets_cycle(self):
        tape = SimpleNamespace(symbols=(), funding={})
        campaign = LifecycleCampaign(tape,{},{},0,45*DAY,'FUNDED',profile=selection('CFT_2STEP','FUNDED'),
                                     lifecycle=F_CYCLE,stress={},extension={})
        campaign.month = '1970-01'
        campaign.balance = CAPITAL+400.
        campaign.payout({},'o',29*DAY)
        self.assertFalse(campaign.payouts)
        self.assertFalse(campaign.locked)
        campaign.payout({},'o',30*DAY)
        self.assertEqual(campaign.balance, CAPITAL+100.)
        self.assertEqual(campaign.cycle_balance, CAPITAL+100.)
        self.assertEqual(campaign.payouts[-1]['cash80'], 240.)
        self.assertEqual(campaign.cycle_anchor, 30*DAY)
        self.assertTrue(campaign.locked)
        campaign.payout({},'c',30*DAY)
        self.assertEqual(len(campaign.payouts),1)


if __name__=='__main__':
    unittest.main()
