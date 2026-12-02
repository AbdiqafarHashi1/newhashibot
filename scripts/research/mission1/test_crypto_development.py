import copy
import json
import unittest
from crypto_development import Account, OUT, enforce_period

SPEC={s:dict(liquidationFee='.01',filters=[dict(filterType='LOT_SIZE',stepSize='.001',minQty='.001',maxQty='100000'),dict(filterType='PRICE_FILTER',tickSize='.01'),dict(filterType='MIN_NOTIONAL',notional='5')]) for s in ('X','Y')}
SIGNAL=dict(strategy_id='test',symbol='X',side=1,stop=95.,target=110.,reference=100.,tp1=110.,partial_fraction=0.,maximum_hold_ms=86400000)

class DevelopmentTests(unittest.TestCase):
    def account(self,limits=None):return Account('t',['test'],1000,1,10,False,SPEC,0,86400000,limits=limits)
    def test_original_defaults_are_unchanged(self):
        a=self.account();self.assertEqual(a.limits,dict(daily_loss_pct=15,peak_loss_pct=60,correlated_open_risk_pct=10,entry_margin_pct=50,max_positions=None))
    def test_position_cap_does_not_restrict_protective_exit(self):
        a=self.account(dict(max_positions=1));opening={s:dict(t=0,o=100.) for s in SPEC}
        a.step(0,{},opening,[SIGNAL,dict(SIGNAL,symbol='Y')],{},dict(X=100.,Y=100.))
        self.assertEqual(set(a.positions),{'X'});self.assertEqual(a.blocked['POSITION_CAP'],1)
        a.exit('X',95.,1,'STOP');a.finish(dict(X=95.,Y=100.))
    def test_configured_daily_limit_closes_on_equity_loss(self):
        a=self.account(dict(daily_loss_pct=1));a.step(0,{},dict(X=dict(t=0,o=100.)),[SIGNAL],{},dict(X=100.))
        a.step(1,{}, {},[],{},dict(X=90.))
        self.assertFalse(a.positions);self.assertTrue(a.daily_lock);self.assertEqual(a.decisions[0]['reason'],'DAILY_OR_PEAK_LOCK')
    def test_bad_policy_does_not_silently_change_risk(self):
        for limits in [dict(martingale=True),dict(max_positions=0),dict(max_positions=True),dict(entry_margin_pct=float('nan'))]:
            with self.subTest(limits=limits),self.assertRaises(ValueError):self.account(limits)
    def test_frozen_development_period_and_final_holdout_are_enforced(self):
        p=json.loads((OUT/'crypto-development-protocol.json').read_text());data=dict(start=1793491200000,end=1795737600000)
        self.assertEqual(enforce_period(data,p),(data['start'],data['end']))
        with self.assertRaisesRegex(ValueError,'FROZEN_DEVELOPMENT'):enforce_period(dict(start=0,end=1),p)
        p=copy.deepcopy(p);p['final_holdout']['start']='2026-11-20T00:00:00Z'
        with self.assertRaisesRegex(ValueError,'FINAL_HOLDOUT'):enforce_period(data,p)

if __name__=='__main__':unittest.main()
