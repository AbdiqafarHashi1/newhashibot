import unittest
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from commodity_study import normalized_move
from flow_study import flow_watch
from premium_study import premium_levels
from session_value import prior_session_levels
from treasury_schedule import validate


class CausalInputs(unittest.TestCase):
    def test_previous_london_weekday_across_dst_requires_every_bucket(self):
        # The UK changes offset between this Friday and Monday.
        index = pd.date_range("2026-03-27T07:05Z", periods=120, freq="5min").astype("int64") // 60_000_000_000
        bars = pd.DataFrame({"close":np.arange(120,dtype=float)+100,"ask_close":np.arange(120,dtype=float)+102},index=index)
        day = pd.Series(["2026-03-30"],index=[7])
        out = prior_session_levels(bars,day)
        self.assertAlmostEqual(out.at[7,"lower"],124.8)
        self.assertAlmostEqual(out.at[7,"upper"],196.2)
        self.assertTrue(prior_session_levels(bars.drop(index[3]),day).isna().all().all())

    def test_flow_crossing_requires_preceding_observation(self):
        bars = pd.DataFrame({"turnover":[np.nan,10,10,10,10],"prior_median":[8]*5,
                             "change":[1]*5,"imbalance":[np.nan,.5,.1,.7,.6]})
        self.assertEqual(flow_watch(bars,1,True).tolist(),[False,False,False,True,False])
        np.testing.assert_array_equal(flow_watch(bars.iloc[:4],1,True),flow_watch(bars,1,True).iloc[:4])

    def test_commodity_variance_excludes_missing_return_and_does_not_span_shock_gap(self):
        t = np.arange(87)*60
        s = pd.Series(np.exp(.002*np.arange(87)),index=t)
        s.iloc[::24] = np.nan
        self.assertTrue(normalized_move(s).isna().all())
        observed=normalized_move(s,True)
        self.assertTrue(np.isnan(observed.iloc[50]))
        self.assertAlmostEqual(observed.iloc[66],np.sqrt(3))
        self.assertEqual(observed.iloc[66],normalized_move(s.iloc[:67],True).iloc[-1])

    def test_premium_cutpoints_precede_the_watch_and_need_a_full_day(self):
        series=pd.Series(np.arange(290,dtype=float),index=np.arange(290)*5)
        a=premium_levels(series)
        self.assertTrue(np.isnan(a.center.iloc[287]))
        self.assertEqual(a.center.iloc[288],143.5)
        series.iloc[288]=-9999
        self.assertEqual(premium_levels(series).center.iloc[288],143.5)

    def test_announced_tender_clocks_convert_dst_and_verify_the_original_document(self):
        for sale,announcement,hour in (("2026-03-06","2026-03-03",18),("2026-03-10","2026-03-05",17)):
            day=datetime.fromisoformat(sale)
            date_text=day.strftime("%B %d, %Y")
            row={"auction_date":sale,"announcemt_date":announcement,"closing_time_comp":"1:00 PM","cusip":"912345678"}
            pdf=(datetime.fromisoformat(announcement).strftime("%B %d, %Y")+"\n912345678\nAuction Date    "+
                 date_text+"\nCompetitive Closing Time      1:00 p.m. ET\n")
            self.assertEqual(datetime.fromtimestamp(validate(row,pdf)*60,timezone.utc).hour,hour)
            with self.assertRaises(ValueError):
                validate(row,pdf.replace("p.m. ET","p.m. PT"))


if __name__=="__main__":
    unittest.main()
