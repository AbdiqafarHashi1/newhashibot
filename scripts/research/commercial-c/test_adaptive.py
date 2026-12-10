import unittest
from dataclasses import replace

import numpy as np
import pandas as pd

from adaptive_selector import Label, Observation, economic_gate, estimate, regime_series, resolved_label, select


class AdaptiveTests(unittest.TestCase):
    def setUp(self):
        self.o=Observation("A",10000,"s","London","aligned","ordinary",True,.01,"pullback",1.)
        self.e=dict(identity="A",at=self.o.at,symbol="EURUSD",side=1,score=1.,key="s")

    def test_regime_prefix_and_gaps(self):
        axis=np.arange(110)*15
        p=pd.Series(np.linspace(100,110,110),index=axis)
        frame=pd.DataFrame(dict(close=p,ask_close=p+.01,low=p-.1,high=p+.1))
        a=regime_series(frame)
        self.assertEqual(a.efficiency.iloc[90],1.)
        self.assertAlmostEqual(a.vol_ratio.iloc[90],1.)
        future=frame.copy()
        future.iloc[91:]*=3
        pd.testing.assert_frame_equal(a.iloc[:91],regime_series(future).iloc[:91])
        frame.iloc[88]=np.nan
        self.assertTrue(np.isnan(regime_series(frame).efficiency.iloc[90]))
        self.assertTrue(np.isnan(regime_series(frame).vol_ratio.iloc[90]))

    def test_gapped_baseline_uses_only_preceding_observed_atrs(self):
        axis=np.arange(260)*15
        p=pd.Series(np.linspace(100,110,len(axis)),index=axis)
        frame=pd.DataFrame(dict(close=p,ask_close=p+.01,low=p-.1,high=p+.1))
        frame.iloc[::64]=np.nan
        self.assertTrue(np.isnan(regime_series(frame).vol_ratio.iloc[187]))
        observed=regime_series(frame,True)
        self.assertAlmostEqual(observed.vol_ratio.iloc[187],1.)
        self.assertTrue(np.isnan(observed.vol_ratio.iloc[194]))
        pd.testing.assert_frame_equal(observed.iloc[:188],regime_series(frame.iloc[:188],True))

    def test_cautious_veto_counts_distinct_dates_and_separates_uncertain_and_negative(self):
        o=replace(self.o,at=60000)
        e=dict(self.e,at=o.at)
        fits=estimate(o,[Label(replace(o,at=o.at-1440*d-i),(o.at-5)*60000,-.5)
            for d in range(1,14) for i in range(3)],True)
        self.assertEqual(fits["cell_days"],13)
        self.assertEqual(fits["cell_se"],0)
        self.assertEqual(select([e],{"A":o},{"A":fits},"cautious",set())[0],[])
        for changed in ({"cell_days":7},{"cell_se":2.},{"support":11.9}):
            self.assertEqual(select([e],{"A":o},{"A":dict(fits,**changed)},"cautious",set())[0],["A"])

    def test_label_requires_resolved_exits_or_observed_miss_and_full_embargo(self):
        event=dict(outcomes={"5_stress":{"state":"target","net_r":1.,"exit_time_bounds_ms":[1,2]},
                             "15_stress":{"state":"outside_entry_zone"}})
        label=resolved_label(self.o,event,120)
        self.assertEqual(label.net_r,.5)
        self.assertEqual(label.available_ms,(self.o.at+121+1440)*60000)
        event["outcomes"]["15_stress"]={"state":"unresolved_gap"}
        self.assertIsNone(resolved_label(self.o,event,120))

    def test_current_future_and_unresolved_information_cannot_alter_a_rank(self):
        past=replace(self.o,at=self.o.at-3000)
        prior=Label(past,(self.o.at-1)*60000,1.)
        hidden=Label(past,self.o.at*60000,9999.)
        future=Label(replace(past,at=self.o.at+1),self.o.at*60000+1,-9999.)
        self.assertEqual(estimate(self.o,[prior]),estimate(self.o,[prior,hidden,future]))
        self.assertLess(estimate(self.o,[prior])["latest_label_ms"],self.o.at*60000)
        self.assertEqual(estimate(self.o,[hidden])["support"],0.)

    def test_regime_and_cost_gate(self):
        self.assertTrue(economic_gate(self.o))
        self.assertFalse(economic_gate(replace(self.o,trend="opposed")))
        self.assertFalse(economic_gate(replace(self.o,trend="range",volatility="elevated",rule="band_return",turns_toward=False)))
        self.assertTrue(economic_gate(replace(self.o,trend="unknown",volatility="unknown")))
        self.assertFalse(economic_gate(replace(self.o,spread_r=.11)))

    def test_ranking_only_changes_simultaneous_competitors_and_never_reads_results(self):
        b=dict(self.e,identity="B",symbol="GBPUSD",score=.5)
        later=dict(b,identity="C",at=self.o.at+20)
        offers=[self.e,b,later]
        features={e["identity"]:replace(self.o,identity=e["identity"],at=e["at"],quality=e["score"]) for e in offers}
        fits={i:dict(sleeve=0.,conditional=s,support=15) for i,s in (("A",-.1),("B",.1),("C",.9))}
        self.assertEqual(select(offers,features,fits,"four_frozen",set())[0],["A"])
        self.assertEqual(select(offers,features,fits,"rank_only",set())[0],["B"])
        ids,held,rejected=select(offers,features,fits,"adaptive",set())
        self.assertEqual(ids,["B"])
        self.assertEqual(([r["id"] for r in held],[r["id"] for r in rejected]),(["A"],["C"]))
        fits["A"]["support"]=1
        self.assertEqual(select(offers,features,fits,"eligibility_only",set())[0],["A"])


if __name__=="__main__":
    unittest.main()
