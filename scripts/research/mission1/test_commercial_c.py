import unittest
import math
from unittest.mock import patch
import numpy as np
from commercial_c_screen import fees
from commercial_c_pairs import model,pair

class CommercialTests(unittest.TestCase):
 def test_calendar_and_strict30day_fee_economics_are_not_confused(self):
  result=fees(100,3,92)
  self.assertEqual(result['calendar_intro_then_regular_net'],-150)
  self.assertEqual(result['strict30day_intro_then_regular_net'],-250)
  self.assertEqual(result['strict30day_all_regular_net'],-300)
  self.assertEqual(result['strict30day_charges'],4)
  self.assertFalse(result['collateral_withdrawal_modeled'])
 def test_exact30day_boundary_and_partial_month_do_not_hide_a_charge(self):
  self.assertEqual(fees(100,1,26)['calendar_intro_then_regular_net'],50)
  self.assertEqual(fees(100,3,90)['strict30day_charges'],3)
  self.assertEqual(fees(100,4,90.01)['strict30day_charges'],4)
 def test_pair_fit_rejects_missing_unusable_or_nonfinite_training(self):
  self.assertIsNone(model(np.zeros(672),np.zeros(672)))
  self.assertIsNone(model(np.zeros(671),np.zeros(671)))
  self.assertIsNone(model(np.full(672,np.nan),np.zeros(672)))
 def test_pair_fit_uses_only_the_supplied_closed_training_prefix(self):
  rng=np.random.default_rng(7);x=5+np.cumsum(rng.normal(0,.005,672));e=np.zeros(672)
  for i in range(1,672):e[i]=.97*e[i-1]+rng.normal(0,.001)
  y=.2+1.5*x+e;r=model(x,y)
  self.assertIsNotNone(r);self.assertGreater(r['beta'],1);self.assertLess(r['beta'],2)
  self.assertEqual(r,model(np.r_[x,99999][:672],np.r_[y,-99999][:672]))
 def test_gap_blocks_new_pair_entries_but_does_not_postpone_an_existing_timeout(self):
  times=[i*900000 for i in range(675)]+[675*900000+2*86400000]
  row=lambda t,p:dict(t=t,o=p,h=p,l=p,c=p)
  data=dict(start=0,end=times[-1]+900000,prices={'BTCUSDT':{'rows':[row(t,100.) for t in times]},'ETHUSDT':{'rows':[row(t,100*math.exp(-.03)) for t in times]}},funding={'BTCUSDT':[],'ETHUSDT':[]})
  frozen=dict(alpha=0.,beta=1.,std=.01,slope=-.01,corr=.99)
  with patch('commercial_c_pairs.load',return_value=(data,None,None)),patch('commercial_c_pairs.model',return_value=frozen):
   result=pair('HISTORY','ETHUSDT','BTCUSDT',False)
  self.assertEqual(result['baskets'],1)
  self.assertEqual(result['receipts'][0]['reason'],'TIMEOUT')

if __name__=='__main__':unittest.main()
