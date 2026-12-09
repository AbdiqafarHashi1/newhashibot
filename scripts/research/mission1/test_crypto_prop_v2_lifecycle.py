"""Focused checks for trade admission and payout-cycle accounting."""
import json
import unittest
from pathlib import Path
from dataclasses import replace
from types import SimpleNamespace

from crypto_prop_2step_campaign import CAPITAL, DAY
from crypto_prop_2step_signals import FVG, Signal
from crypto_prop_profiles import selection
from crypto_prop_v2_lifecycle import (
    F_CYCLE, LifecycleCampaign, breakout_extension, eligible, gross_cycle_debit, max_incremental_risk,
)


class LifecycleTests(unittest.TestCase):
    def test_shared_typescript_parity_fixture(self):
        path = Path(__file__).resolve().parents[3]/'docs/research/crypto-prop-v2-lifecycle-20261209/FUNDED_PARITY.json'
        fixture = json.loads(path.read_text())
        for row in fixture['eligibility']:
            self.assertEqual(eligible(row['now'],row['anchor'],set(row['entryDays'])),row['expected'])
        for section,engine in (('debit',gross_cycle_debit),('stopBudget',max_incremental_risk)):
            for row in fixture[section]:
                self.assertAlmostEqual(engine(*row['arguments']),row['expected'])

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

    def test_risk_cap_precedes_lot_rounding(self):
        tape = SimpleNamespace(symbols=(), funding={}, mark={})
        campaign = LifecycleCampaign(tape,{},{},0,45*DAY,'FUNDED',profile=selection('CFT_2STEP','FUNDED'),
                                     lifecycle=replace(F_CYCLE, funded_buffer=.0125),
                                     stress={'rounding': True},extension={})
        signal = Signal('BTCUSDT',FVG,-1,76000.)
        quotes = {'BTCUSDT': {'o':74000.}}
        # The original lot can be placed with $50 risk. The revised funded
        # cap only has $1.75 available, so the order falls below 0.001 BTC.
        self.assertEqual(campaign.finalize_entry_risk(.0025,22882.,signal,quotes),0.)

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

    def test_recent_profit_crosses_calendar_boundary_and_cannot_be_debited_twice(self):
        tape = SimpleNamespace(symbols=(), funding={})
        campaign = LifecycleCampaign(tape,{},{},0,62*DAY,'FUNDED',profile=selection('CFT_2STEP','FUNDED'),
                                     lifecycle=replace(F_CYCLE,cycle_harvest=.02,rolling_days=30),
                                     stress={},extension={})
        campaign.month = '1970-01'
        campaign.at = 10*DAY
        campaign.book(300., 'price_pnl')
        campaign.at = 25*DAY
        campaign.book(250., 'price_pnl')
        campaign.month = '1970-02'
        campaign.at = 31*DAY
        campaign.payout({},'o',31*DAY)
        self.assertAlmostEqual(campaign.payouts[0]['gross'],412.5)
        campaign.month = '1970-03'
        campaign.locked = False
        campaign.at = 61*DAY
        campaign.payout({},'o',61*DAY)
        self.assertEqual(len(campaign.payouts),1)


if __name__=='__main__':
    unittest.main()
