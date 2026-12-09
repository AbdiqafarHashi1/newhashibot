import unittest
from dataclasses import replace
from accounts import Account, Arm, MONTHLY
from reference import CAPITAL, DAY, EVIDENCE, FIRST, HOUR, SYMBOL_UNIVERSE, Tape, pinned_inputs, read_json
from crypto_prop_2step_signals import Signal, DONCHIAN
from lifecycle_audit import project
from diagnostic import summarize


class PolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.profile=pinned_inputs()[-1]
        cls.bar=dict(o=100.,h=100.1,l=99.9,c=100.,v=100.)
        cls.quotes={s:cls.bar.copy() for s in SYMBOL_UNIVERSE}
        clock=range(FIRST-25*HOUR,FIRST+80*DAY,HOUR)
        source={s:{t:{**cls.bar,"t":t} for t in clock} for s in SYMBOL_UNIVERSE}
        cls.tape=Tape(dict(klines=source,markPriceKlines=source,fundingRate={s:{} for s in source}),SYMBOL_UNIVERSE)

    def acct(self,arm=MONTHLY,stage="FUNDED",post=False):
        a=Account(self.tape,{}, {}, FIRST,FIRST+80*DAY,stage,profile=self.profile,arm=arm,raw={},post_pass=post)
        a.month="2025-01";a.day=FIRST//DAY
        return a

    def payout(self,a,t):
        a.at=t;a.payout(self.quotes,"o",t)

    def test_lock_precedes_eligibility_survives_boundary_and_debit_is_once(self):
        a=self.acct()
        a.cycle_anchor=FIRST+10*DAY
        self.payout(a,a.cycle_anchor)
        a.balance+=1300
        self.payout(a,FIRST+29*DAY)
        self.assertIsNotNone(a.secured)
        self.assertFalse(a.payouts)
        a.step(FIRST+31*DAY)
        self.assertIsNotNone(a.secured)
        t=a.cycle_anchor+30*DAY
        self.payout(a,t)
        self.assertEqual(a.wait_until,t+8*HOUR)
        self.payout(a,t+7*HOUR)
        self.assertFalse(a.payouts)
        self.payout(a,t+8*HOUR)
        self.payout(a,t+8*HOUR)
        self.assertEqual(len(a.payouts),1)
        self.assertAlmostEqual(a.payouts[0]["cash80"],936)
        self.assertAlmostEqual(a.balance,25130)
        self.assertEqual(a.next_month,"2025-02")

    def test_qualifying_days_reserve_and_flat_reconciliation(self):
        a=self.acct(replace(MONTHLY,reserve=.085))
        a.balance=24000
        self.payout(a,FIRST)
        a.balance+=1400
        a.cycle_days=set(range(FIRST//DAY,FIRST//DAY+15))
        self.payout(a,FIRST+15*DAY)
        self.assertEqual(a.secured["requested_gross"],400)
        self.payout(a,FIRST+15*DAY+8*HOUR)
        self.assertEqual(a.balance,CAPITAL)
        self.assertEqual(a.payouts[0]["cash80"],320)

    def test_monthly_gain_requires_booked_and_liquidatable_profit(self):
        a=self.acct()
        self.payout(a,FIRST)
        a.enter(Signal("BTCUSDT",DONCHIAN,1,2.,True),self.quotes,self.quotes)
        a.balance=26310
        weak={**self.quotes,"BTCUSDT":{**self.bar,"o":95.}}
        a.payout(weak,"o",FIRST+HOUR)
        self.assertIsNone(a.secured)
        a.payout(self.quotes,"o",FIRST+HOUR)
        self.assertIsNotNone(a.secured)
        self.assertFalse(a.positions)
        count=len(a.entries)
        a.enter(Signal("BTCUSDT",DONCHIAN,1,2.,True),self.quotes,self.quotes)
        self.assertEqual(len(a.entries),count)

    def test_post_pass_start_and_phase_reset(self):
        a=self.acct(stage="PHASE_1")
        a.balance=27100;a.advance(self.quotes,FIRST+HOUR)
        self.assertEqual((a.stage,a.balance),("PHASE_2",CAPITAL))
        a.balance=26400;a.advance(self.quotes,FIRST+2*HOUR)
        self.assertEqual((a.stage,a.balance,a.cycle_anchor),("FUNDED",CAPITAL,FIRST+2*HOUR))
        self.assertEqual(a.ready,FIRST+3*HOUR)
        self.assertEqual(self.acct(post=True).ready,FIRST+HOUR)

    def test_reduced_risk_and_guard_dont_cross_account_boundaries(self):
        a=self.acct();other=self.acct()
        a.observe(23900,FIRST)
        self.assertTrue(a.reduced)
        self.assertEqual(a.nominal(23900),.0025)
        self.assertEqual(other.nominal(CAPITAL),.0055)
        a.observe(24900,FIRST+HOUR)
        self.assertFalse(a.reduced)
        a.observe(22800,FIRST+HOUR)
        self.assertTrue(a.paused)
        self.assertFalse(other.paused)

    def test_continuation_uses_exact_sprint_only_risk_below_and_above_par(self):
        f=self.acct(replace(MONTHLY,sizing="phase2"))
        for stage in ("PHASE_1","PHASE_2"):
            ev=self.acct(stage=stage)
            for equity in (23000.,24250.,25000.,25500.,26000.):
                self.assertAlmostEqual(ev.nominal(equity),ev.risk_fraction(equity))
                if stage=="PHASE_2":
                    self.assertAlmostEqual(f.nominal(equity),ev.risk_fraction(equity))

    def test_cycle_opens_before_first_settlement(self):
        a=self.acct()
        def overnight_debit(marks):
            a.balance-=100.
        a.fund=overnight_debit
        a.step(FIRST)
        self.assertEqual(a.month_book_anchor,CAPITAL)
        self.assertEqual(a.balance,CAPITAL-100.)

    def test_floating_loss_and_conservative_multi_symbol_envelope_are_distinct(self):
        a=self.acct();other=self.acct()
        for s in ("BTCUSDT","ETHUSDT"):
            a.enter(Signal(s,DONCHIAN,1,3.,True),self.quotes,self.quotes)
        a.adverse_bound(self.quotes,self.quotes)
        a.observe(22700,FIRST+HOUR,peak=False)
        self.assertTrue(a.bound_failure)
        other.observe(22700,FIRST+HOUR)
        self.assertFalse(other.bound_failure)
        self.assertEqual(other.failure,"DAILY_LOSS")

    def test_margin_and_narrow_headroom_reduce_actual_liability(self):
        a=self.acct(replace(MONTHLY,sizing="fixed",risk=.015))
        a.balance=22880
        a.enter(Signal("BTCUSDT",DONCHIAN,1,.05,True),self.quotes,self.quotes)
        self.assertLess(a.entries[0]["risk_pct"],a.entries[0]["nominal_pct"])
        self.assertLessEqual(a.entries[0]["liability"],1.25+1e-6)
        b=self.acct(replace(MONTHLY,sizing="fixed",risk=.015,cap=False))
        b.enter(Signal("BTCUSDT",DONCHIAN,1,.05,True),self.quotes,self.quotes)
        first=b.entries[0]
        self.assertLessEqual(first["quantity"]*first["entry"],10*CAPITAL)

    def test_modeled_outbox_replayed_or_conflicting_cycle(self):
        e=dict(anchor=0,target_at=10,secured_at=10,net_secured=1300)
        self.assertEqual(len(project("a",[e,e],[])),1)
        self.assertEqual(len(next(iter(project("a",[e],[]).values()))["modeled_notifications"]),4)
        with self.assertRaises(ValueError):
            project("a",[e,{**e,"net_secured":1400}],[])


if __name__=="__main__":
    unittest.main()

