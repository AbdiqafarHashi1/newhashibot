from unittest import TestCase
from unittest.mock import patch

from crypto_prop_2step_campaign import CAPITAL
from crypto_prop_2step_data import HOUR,epoch
from crypto_prop_2step_signals import DONCHIAN,FVG,MONDAY,Signal
from crypto_prop_4h_upgrade import GStopOverlay,MOMENTUM,UpgradeCampaign,momentum_pullbacks
from test_crypto_prop_2step_campaign import TIME,bar,fixture


def engine(stage='PHASE_1'):
    result=UpgradeCampaign(fixture(),{},{},TIME,TIME+24*HOUR,stage)
    result.month='2025-01'
    result.day=TIME//(24*HOUR)
    return result


class CryptoPropUpgradeTest(TestCase):
    def test_stage_sizing_daily_latch_and_cash_lock(self):
        for stage,risk in (('PHASE_1',1.15),('PHASE_2',.90),('FUNDED',.55)):
            with self.subTest(stage=stage):
                a=engine(stage)
                q,m=a.tape.prices(TIME)
                a.enter(Signal('BTCUSDT',FVG,1,97.),q,m)
                self.assertAlmostEqual(a.entries[0]['risk_pct'],risk)
        a=engine()
        a.observe(CAPITAL*.9781,TIME)
        self.assertFalse(a.paused)
        a.observe(CAPITAL*.978,TIME)
        self.assertTrue(a.paused)
        self.assertIsNone(a.failure)
        f=engine('FUNDED')
        quotes,_=f.tape.prices(TIME)
        f.book(1124.99,'price_pnl')
        f.funded_lock(quotes,'o',TIME)
        self.assertEqual(f.payouts,[])
        f.book(.01,'price_pnl')
        f.funded_lock(quotes,'o',TIME)
        self.assertEqual(len(f.payouts),1)
        self.assertAlmostEqual(f.payouts[0]['cash80'],900.)

    def test_c1_c2_exit_rules_unchanged_and_c3_inadmissible(self):
        a=engine()
        self.assertIsNone(a.runner_policy(FVG))
        self.assertEqual(a.runner_policy(DONCHIAN),(1.5,2.2))
        self.assertEqual(a.runner_policy(MOMENTUM),(1.35,2.0))
        q,m=a.tape.prices(TIME)
        a.enter(Signal('BTCUSDT',MONDAY,1,97.),q,m)
        self.assertEqual(a.positions,{})

    def test_c4_closed_rejection_volume_and_stop_symmetric(self):
        start=epoch('2025-01-01')
        prior=[bar(start+i*HOUR,103.,105.,102.,104.) for i in range(51*24)]
        at=prior[-1]['t']+HOUR

        def build(volume, reverse=False, wick=102.):
            rows=prior[:-4]+[bar(at-(4-i)*HOUR,103.,105.,wick,104.) for i in range(4)]
            rows.extend(bar(at+i*HOUR,104.,107.,103.,106.,volume) for i in range(4))
            if reverse:
                rows=[dict(x,o=210-x['o'],h=210-x['l'],l=210-x['h'],c=210-x['c']) for x in rows]
            def mocked_ema(values,n):
                level=103. if n==21 else 99. if len(values)<100 else 101.
                return [210-level if reverse else level]*len(values)
            with patch('crypto_prop_4h_upgrade.ema',side_effect=mocked_ema), \
                 patch('crypto_prop_4h_upgrade.atr',side_effect=lambda x,n:[2.]*len(x)), \
                 patch('crypto_prop_4h_upgrade.adx',side_effect=lambda x,n:[24.]*len(x)):
                return list(momentum_pullbacks('BTCUSDT',rows,at,at+5*HOUR))
        trigger=at+4*HOUR
        self.assertEqual(build(130.),[(trigger,Signal('BTCUSDT',MOMENTUM,1,100.5))])
        self.assertEqual(build(130.,reverse=True),[(trigger,Signal('BTCUSDT',MOMENTUM,-1,109.5))])
        self.assertEqual(build(120.),[])
        self.assertEqual(build(130.,wick=101.),[])

    def test_g_overlay_tightens_runner_without_touching_fvg(self):
        tape=fixture()
        trail={s:{} for s in tape.trade}
        overlay={'BTCUSDT':{TIME+HOUR:(1,98.5)},'ETHUSDT':{TIME+HOUR:(1,98.5)}}
        a=GStopOverlay(tape,{},trail,TIME,TIME+4*HOUR,'FUNDED',stop_overlay=overlay)
        a.month='2025-01'
        q,m=tape.prices(TIME)
        a.enter(Signal('BTCUSDT',MOMENTUM,1,97.),q,m)
        a.enter(Signal('ETHUSDT',FVG,1,97.),q,m)
        a.interval_exits(q,TIME+HOUR)
        self.assertEqual(a.positions['BTCUSDT'].stop,98.5)
        self.assertIsNone(a.positions['BTCUSDT'].target)
        self.assertEqual(a.positions['ETHUSDT'].stop,97.)
