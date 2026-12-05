import math,unittest
from commercial_d import policy_risk,fee_outcomes,DiagnosticAccount
from commercial_d_flow import markouts
class Diagnostics(unittest.TestCase):
 def test_three_percent_does_not_expand_shared_budget(self):
  from crypto_personal_screen import Account
  from test_crypto_personal_screen import SPEC,SIGNAL
  specs={**SPEC,'Y':SPEC['X']};a=Account('test',['test'],1000,3,10,False,specs,0,86400000,limits={'correlated_open_risk_pct':3})
  a.step(0,{}, {'X':dict(t=0,o=100.),'Y':dict(t=0,o=100.)},[SIGNAL,dict(SIGNAL,symbol='Y')],{}, {'X':100.,'Y':100.})
  self.assertEqual(len(a.positions),1)
  self.assertEqual(a.blocked['CORRELATED_CRYPTO_RISK_CAP'],1)
 def test_partial_cash_reconciles_under_diagnostic_wrapper(self):
  from test_crypto_personal_screen import SPEC,SIGNAL
  a=DiagnosticAccount('test',['test'],1000,1,10,False,SPEC,0,86400000,profile='TEST',timing='NOW')
  a.step(0,{}, {'X':dict(t=0,o=100.)},[dict(SIGNAL,partial_fraction=.5)],{}, {'X':100.})
  a.step(60000,{'X':dict(t=0,o=101.,h=115.,l=99.,c=112.)},{},[],{}, {'X':112.})
  r=a.finish({'X':112.})
  self.assertEqual(r['closed_decisions'],1)
  self.assertEqual(r['individual_exit_fills'],2)
  self.assertAlmostEqual(r['ending_balance']-1000,sum(d['net'] for d in a.decisions))
 def test_standard_reduces_before_escalating(self):
  self.assertEqual(policy_risk('STANDARD',10,0,5,0,False),.5)
  self.assertEqual(policy_risk('STANDARD',4,0,0,0,False),2)
  self.assertEqual(policy_risk('STANDARD',4,0,0,3,False),.5)
 def test_growth_guards_and_weekend(self):
  self.assertEqual(policy_risk('SMART_GROWTH',0,0,14,0,False),0)
  self.assertEqual(policy_risk('GROWTH_2PCT',0,-8,0,0,False),0)
  self.assertEqual(policy_risk('SMART_GROWTH',0,0,0,0,True),1.125)
 def test_fee_charges_do_not_underbill_92days(self):
  f=fee_outcomes(200,92,3)
  self.assertEqual(f['29']['strict30day_net'],84)
  self.assertEqual(f['intro50_then100']['strict30day_net'],-150)
  self.assertFalse(f['fees_withdrawn_from_collateral'])
 def test_flow_horizons_and_nonoverlap(self):
  seconds={t:dict(p=100+t*.01) for t in range(1000)}
  events=[dict(at=t,hypothesis='TEST',side=1) for t in [0,60,180,200]]
  got=markouts(seconds,events)
  self.assertEqual([e['at'] for e in got],[0,180])
  self.assertAlmostEqual(got[0]['reference_markouts_bps']['60'],60)
 def test_missing_trade_markout_never_invents_quote(self):
  self.assertEqual(markouts({0:dict(p=100)},[dict(at=0,hypothesis='TEST',side=1)]),[])
 def test_future_perturbation_preserves_past_horizon(self):
  seconds={t:dict(p=100.) for t in range(300)};e=[dict(at=0,hypothesis='TEST',side=-1)]
  a=markouts(seconds,e);seconds[180]['p']=50;b=markouts(seconds,e)
  self.assertEqual(a[0]['reference_markouts_bps']['30'],b[0]['reference_markouts_bps']['30'])
  self.assertNotEqual(a[0]['reference_markouts_bps']['180'],b[0]['reference_markouts_bps']['180'])
if __name__=='__main__':unittest.main()
