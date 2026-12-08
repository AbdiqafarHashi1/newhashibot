from unittest import TestCase

from crypto_prop_2step_campaign import CAPITAL
from crypto_prop_2step_data import HOUR,SYMBOLS
from crypto_prop_2step_signals import FVG,MONDAY,Signal
from crypto_prop_c1_c2_macro import TwoEngineCampaign,Verification90Campaign,macro_filter
from crypto_prop_4h_upgrade import MOMENTUM
from test_crypto_prop_2step_campaign import TIME,bar,fixture


class TwoEngineMacroTest(TestCase):
    def test_stage_risk_and_c1_c2_only(self):
        expected={'PHASE_1':1.15,'PHASE_2':1.10,'FUNDED':.55}
        for stage,risk in expected.items():
            for cls in (TwoEngineCampaign,Verification90Campaign):
                with self.subTest(stage=stage,engine=cls.__name__):
                    tape=fixture()
                    a=cls(tape,{},{},TIME,TIME+24*HOUR,stage)
                    a.month='2025-01'
                    a.day=TIME//(24*HOUR)
                    q,m=tape.prices(TIME)
                    for unapproved in (MONDAY,MOMENTUM):
                        a.enter(Signal('BTCUSDT',unapproved,1,97.),q,m)
                    self.assertFalse(a.positions)
                    a.enter(Signal('BTCUSDT',FVG,1,97.),q,m)
                    desired=.90 if stage=='PHASE_2' and cls==Verification90Campaign else risk
                    self.assertAlmostEqual(a.entries[0]['risk_pct'],desired)
                    self.assertEqual(a.daily_breaker,.022)
                    self.assertEqual(a.funded_profit,.045)

    def test_macro_entry_gate_respects_completed_h4_and_flat_allowance(self):
        start=TIME//(4*HOUR)*(4*HOUR)
        trade={s:{start+i*HOUR:bar(start+i*HOUR) for i in range(100)} for s in SYMBOLS}
        signals=[Signal('BTCUSDT',FVG,1,97.),Signal('BTCUSDT',FVG,-1,103.)]
        pending={start+3*HOUR:signals,start+96*HOUR:signals,start+100*HOUR:signals}
        gated=macro_filter(trade,pending)
        self.assertEqual(gated[start+3*HOUR],[])
        self.assertEqual(gated[start+96*HOUR],[])
        self.assertEqual(gated[start+100*HOUR],signals)

    def test_risk_increase_keeps_same_static_floor(self):
        for cls in (TwoEngineCampaign,Verification90Campaign):
            a=cls(fixture(),{},{},TIME,TIME+24*HOUR,'PHASE_2')
            a.day_open=CAPITAL*.93
            a.observe(CAPITAL*.90,TIME)
            self.assertIsNone(a.failure)
            a.observe(CAPITAL*.90-.01,TIME)
            self.assertEqual(a.failure,'STATIC_LOSS')
