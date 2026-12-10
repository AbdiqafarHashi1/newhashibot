import unittest
from decimal import Decimal

import numpy as np
import pandas as pd

from standalone_signals import at_local, concentrations, curve_state, notional, prior_days


class CausalSignals(unittest.TestCase):
    def test_prior_range_excludes_the_current_day_and_rejects_a_broken_week(self):
        ix=pd.date_range("2025-09-01 17:00","2025-09-17 17:00",freq="5min",tz="America/New_York")
        prices=pd.DataFrame({"high":2.,"low":1.},index=ix.asi8//60_000_000_000)
        at=at_local("2025-09-15","17:00","America/New_York")
        original=prior_days(prices)
        a=prices.copy()
        a.loc[at:,"high"]=100.
        self.assertEqual(prior_days(a).loc["2025-09-16","median7"],original.loc["2025-09-16","median7"])
        self.assertEqual(prior_days(a).loc["2025-09-16","high"],2.)
        missing=at_local("2025-09-11","10:00","America/New_York")
        b=prior_days(prices.drop(prices.loc[missing:missing+60].index))
        self.assertTrue(np.isnan(b.loc["2025-09-16","median7"]))

    def test_curve_uses_same_pair_after_one_whole_publication_session(self):
        dates=pd.bdate_range("2025-09-01","2025-09-16").strftime("%Y-%m-%d")
        curve=pd.DataFrame({"2025-09-17":np.arange(len(dates))+20.,"2025-10-22":np.arange(len(dates))+20.,
                            "2025-11-19":np.full(len(dates),25.),"2025-12-17":np.full(len(dates),26.)},index=dates)
        at=at_local("2025-09-16","09:30","Asia/Tokyo")
        observed=curve_state(curve,at)
        self.assertEqual(observed["settlement_day"],"2025-09-12")
        self.assertEqual(observed["embargo_session"],"2025-09-15")
        self.assertEqual(observed["front"],"2025-10-22")
        changed=curve.copy()
        changed.loc["2025-09-15":]=999
        self.assertEqual(observed,curve_state(changed,at))

    def test_reports_count_distinct_surviving_originals_and_lower_bound_size(self):
        k=Decimal("1.15")
        rows=[("A","2025-09-10",k,Decimal(30)),("B","2025-09-10",k,Decimal(35)),
              ("C","2025-09-10",k,Decimal(40)),("D","2025-09-11",k,Decimal(100))]
        self.assertEqual(concentrations([(set(),rows),({"B"},[rows[0]])],"2025-09-10"),{k:(2,Decimal(70),["A","C"])})
        self.assertEqual(notional({"Notional currency-Leg 1":"EUR","Notional amount-Leg 1":"50,000,000+"}),Decimal(50000000))


if __name__=="__main__":
    unittest.main()
