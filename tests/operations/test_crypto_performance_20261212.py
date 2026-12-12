"""Meaningful accounting invariants for the frozen offline crypto study."""
from pathlib import Path
import sys,unittest
import numpy as np
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'scripts/research/crypto-performance-20261212'))
from grid import configurations
from account_replay import Account,INITIAL,H,DAY,minimum_qualifying_trade
from features import opening_flow_side

def fixture(bars,funding=None):
 q=np.array([[bar] for bar in bars],dtype=float)
 return dict(clock=np.array([i*H for i in range(len(bars))]),quote=q,mark=q.copy(),funding=np.array([[x] for x in (funding or [0]*len(bars))]),atr=np.ones((len(bars),1)),h4atr=np.ones((len(bars),1)),symbols=('BTCUSDT',))

def run(bars,exit='FULL_1R_48H',funding=None,offers=None,**kwargs):
 p=fixture(bars,funding)
 return Account(p,offers or {0:[(0,1,2.,True,'test')]},{'exit':exit},'VIP',0,len(bars)*H,ledger=True,**kwargs).run()

class CryptoPerformanceTest(unittest.TestCase):
 def test_frozen_grid_counts_mechanisms_and_parameters_honestly(self):
  rows=configurations();self.assertEqual(len(rows),104);self.assertEqual(len({r['id'] for r in rows}),104)
  self.assertEqual(sum(len(r['families'])==1 for r in rows),72)
  self.assertEqual(len({f for r in rows for f in r['families']}),6)

 def test_ambiguous_stop_target_is_loss_and_roundtrip_costs_are_in_risk(self):
  r=run([[100,105,95,101]])
  self.assertEqual(r['trades'][0]['reason'],'STOP_FIRST');self.assertAlmostEqual(r['trades'][0]['net_r'],-1,places=10)
  self.assertEqual(r['closed'],1);self.assertGreater(r['fees'],0)

 def test_partial_counted_once_and_samebar_return_is_conservative(self):
  r=run([[100,103,99,102]],exit='HALF_1R_RUN_3R_96H')
  self.assertEqual(r['closed'],1);self.assertEqual(r['trades'][0]['reason'],'TP1_THEN_PROTECTED_OHLC')
  self.assertLess(r['trades'][0]['net_r'],.5);self.assertGreater(r['trades'][0]['net_r'],0)
  self.assertEqual(r['stats']['partial_closes'],1)

 def test_funding_applies_to_existing_position_not_same_clock_entry(self):
  bars=[[100,100.2,99.8,100],[100,100.2,99.8,100]]
  r=run(bars,funding=[.01,.001]);p=r['entry_ledger'][0]
  self.assertAlmostEqual(r['funding'],-100*p['quantity']*.001,places=10)
  self.assertEqual(r['stats']['funding_events'],1)
  self.assertEqual(r['trades'][0]['reason'],'END_MARK_TO_MARKET')

 def test_unfilled_signal_is_never_backdated(self):
  r=run([[100,100.2,99.8,100],[110,111,109,110]],offers={1:[(0,1,2.,True,'test')]})
  self.assertEqual(r['entry_ledger'][0]['at'],H);self.assertAlmostEqual(r['entry_ledger'][0]['entry'],110*1.0005)

 def test_end_marking_includes_exit_fee_and_slippage(self):
  r=run([[100,100.1,99.9,100]])
  self.assertEqual(r['open_at_end_marked_closed'],1)
  self.assertLess(r['return_pct'],0);self.assertLess(r['trades'][0]['net'],0)
  self.assertAlmostEqual(INITIAL*(1+r['return_pct']/100),INITIAL+sum(t['net'] for t in r['trades']))

 def test_qualifying_day_requires_notional_and_absolute_gross_move(self):
  self.assertTrue(minimum_qualifying_trade(1250,12.5));self.assertTrue(minimum_qualifying_trade(1250,-12.5))
  self.assertFalse(minimum_qualifying_trade(1249,15));self.assertFalse(minimum_qualifying_trade(1250,12.49))

 def test_flow_uses_preceding_completed_bar_and_directional_constraints(self):
  self.assertEqual(opening_flow_side((100,101,99,100.8),1,.25,1,.25),1)
  self.assertEqual(opening_flow_side((100,101,99,100.8),1,.24999,1,.25),0)
  self.assertEqual(opening_flow_side((100,101,99,100.8),1,.25,-1,.25),0)
  self.assertEqual(opening_flow_side((100,103,99,102.8),1,.5,1,.25),0)

 def test_provider_minimum_days_cannot_be_satisfied_by_partial_fills(self):
  p=fixture([[100,100.1,99.9,100]])
  a=Account(p,{}, {'exit':'FULL_1R_48H'},'HYRO_EVAL',0,H)
  a.balance=INITIAL*1.1;a.provider_daily.update({d:INITIAL*.025 for d in range(4)})
  a.qualifying_days={0,1,2};a.objective(0,0,0);self.assertEqual(len(a.phases),0)
  a.qualifying_days.add(3);a.objective(0,0,0);self.assertEqual(len(a.phases),1)

if __name__=='__main__':unittest.main()
