import unittest
from types import SimpleNamespace
import numpy as np
import pandas as pd

from acquire import snapshot_date
from panel import DAY,FIVE,HOUR,stamp
from strategies import Offer
from subscriber import day_grid, evaluate, trade
from generation6 import fit

class SubscriberTest(unittest.TestCase):
    def setUp(self):
        self.at=stamp("2025-06-03")
        self.bars=np.tile(np.array([100.,101.,99.,100.]),(40,1))
        self.funding=np.zeros(40)
        self.tape=SimpleNamespace(start=self.at,native={"AUSDT":self.bars},funding={"AUSDT":self.funding})
        self.offer=Offer(self.at,"AUSDT",1,100,5,.8,"trial","range",self.at-HOUR)
        self.cfg=dict(family="trial",width=2,target=2,hours=1)
    def test_stop_first_and_adverse_gap(self):
        self.bars[1]=[85,125,80,115]
        r=trade(self.tape,self.offer,self.cfg,0,self.at+DAY)
        self.assertEqual((r["status"],r["gross_r"],r["ambiguous"]),("stop",-1.5,True))
        self.assertEqual(trade(self.tape,self.offer,self.cfg,15,self.at+DAY)["status"],"invalidated_before_arrival")
    def test_delay_never_moves_brackets_and_prepublish_bars_cannot_fill(self):
        self.bars[3]=[104,106,99,102]
        self.assertEqual(trade(self.tape,self.offer,self.cfg,15,self.at+DAY)["status"],"outside_entry_zone")
        self.bars[1,1]=121
        self.assertEqual(trade(self.tape,self.offer,self.cfg,15,self.at+DAY)["status"],"target_before_arrival")
    def test_signed_funding_fees_and_partial_size(self):
        self.funding[:3]=[100.,.2,.4]
        self.bars[1]=[103,106,102,105]
        self.bars[2]=[103,121,102,118]
        r=trade(self.tape,self.offer,{**self.cfg,"partial":.5},0,self.at+DAY)
        self.assertEqual(r["status"],"partial_then_target")
        self.assertAlmostEqual(r["funding_r"],(.2+.4/2)/10)
        self.assertEqual(r["exit"],112.5)
        self.assertAlmostEqual(r["gross_r"]-.0015*r["side_notional_r"]-r["funding_r"],1.178125)
        self.bars[1]=[100,106,98,104]
        r=trade(self.tape,self.offer,{**self.cfg,"partial":.5},0,self.at+DAY)
        self.assertEqual((r["status"],r["exit"],r["ambiguous"]),("partial_then_protected_stop",102.5,True))
    def test_missing_prices_funding_and_truncated_horizon(self):
        self.bars[4,:]=np.nan
        self.assertEqual(trade(self.tape,self.offer,self.cfg,0,self.at+DAY)["status"],"open_path_gap")
        self.bars[4]=[100,101,99,100];self.funding[5]=np.nan
        self.assertEqual(trade(self.tape,self.offer,self.cfg,0,self.at+DAY)["status"],"funding_unknown")
        for config in (self.cfg,{**self.cfg,"partial":.5}):
            self.assertEqual(trade(self.tape,self.offer,config,0,self.at+3*FIVE)["status"],"open_at_cutoff")
    def test_fold_keeps_nairobi_boundary_zeroes_and_deduplicates(self):
        self.assertEqual(len(day_grid(stamp("2025-06-01"),stamp("2025-09-01"))),93)
        self.assertEqual(snapshot_date("2025-09").isoformat(),"2025-08-24")
        watches=pd.DataFrame({"AUSDT":[True]},index=[self.at-HOUR])
        res,ledger=evaluate(self.tape,{("trial",1):(watches,[self.offer,self.offer])},[self.cfg],"discovery",ledger=True)
        self.assertEqual((res["confirmed"],res["publishable"],len(ledger),res["zero_days"]),(2,1,1,92))
        self.assertEqual(res["selection_rejections"],{"same_batch_symbol":1})
        self.assertIsNone(res["transport_delivered"])
    def test_short_funding_and_insufficient_calibration(self):
        offer=Offer(self.at,"AUSDT",-1,100,5,.8,"trial","range",self.at-HOUR)
        self.funding[1]=.1
        r=trade(self.tape,offer,self.cfg,0,self.at+DAY)
        self.assertAlmostEqual(r["funding_r"],-.01)
        self.assertIsNone(fit([[0.]]*100,[0.]*100,[1.]*100))

if __name__=="__main__":
    unittest.main()
