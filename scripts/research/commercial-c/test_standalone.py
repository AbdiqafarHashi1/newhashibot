import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch
from decimal import Decimal

import numpy as np
import pandas as pd

from aud_transfer import decode_bundle
from currency_momentum import CURRENCIES, friday_for, ranked_week
from directional_screen import changes
from petroleum_sources import numeric_table
from real_yield_study import read_vintage, yield_shock
from petroleum_study import oil_news
from standalone_signals import FIELDS, at_local, checksum, concentrations, curve_state, edition, notional, prior_days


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

    def test_price_event_closes_two_legs_and_resets_when_a_quote_bucket_is_missing(self):
        path = pd.Series([100., 101., 103., 102., 101.8, 102.9, 103.5], index=range(0,35,5))
        found = list(changes(path, 1.))
        self.assertEqual([(at, side) for at,side,_,_ in found], [(25, 1)])
        self.assertAlmostEqual(found[0][2], 2.)
        self.assertAlmostEqual(found[0][3], .2)
        self.assertEqual(found, list(changes(path.loc[:25], 1.)))
        path.loc[20] = np.nan
        self.assertEqual(list(changes(path, 1.)), [])

    def test_joint_currency_download_rejects_a_single_wrong_vintage(self):
        header = ["observation_date", *[s[1]+"_20260703" for s in CURRENCIES.values()]]
        csv = ",".join(header) + "\n2026-06-26," + ",".join(["1.0"]*7)
        self.assertEqual(decode_bundle(csv, "2026-07-03", "2026-05-07")["AUD"], [("2026-06-26","1.0")])
        with self.assertRaises(ValueError):
            decode_bundle(csv.replace("DEXJPUS_20260703","DEXJPUS_20261210"), "2026-07-03", "2026-05-07")

    def test_weekly_momentum_uses_prior_friday_inverts_usd_legs_and_rejects_boundary_ties(self):
        day, friday = "2025-09-08", "2025-09-05"
        self.assertEqual(friday_for("2025-09-12"), friday)
        dates = pd.bdate_range(end="2025-09-04", periods=21).strftime("%Y-%m-%d")
        moves = {"AUD": "1.10", "CAD": "1.25", "CHF": "1.25", "EUR": "1.04",
                 "GBP": "1.04", "JPY": "0.80", "NZD": "0.90"}
        vintages = {friday+"-"+c: {"observations": list(zip(dates, ["1"]*20+[moves[c]]))} for c in CURRENCIES}
        eligible, info = ranked_week(vintages, day)
        self.assertEqual(eligible, {"AUD": 1, "CAD": -1, "CHF": -1, "JPY": 1})
        self.assertAlmostEqual(info["returns_usd_per_currency"]["JPY"], .25)
        vintages[friday+"-CHF"]["observations"][-1] = (dates[-1], "1.000")
        vintages[friday+"-GBP"]["observations"][-1] = (dates[-1], ".90")
        self.assertEqual(ranked_week(vintages, day)[0], {"AUD": 1, "JPY": 1, "CAD": -1})
        vintages["2025-09-12-JPY"] = {"observations": []}
        self.assertEqual(ranked_week(vintages, day)[1]["vintage"], friday)
        self.assertEqual(ranked_week({k:v for k,v in vintages.items() if k!=friday+"-CAD"}, day)[0], {})

    def test_real_yields_require_the_requested_vintage_and_a_strictly_past_window(self):
        csv = "observation_date,DFII10_20250912\n2025-09-11,1.70"
        self.assertEqual(read_vintage(csv, "2025-09-12", "2025-08-23"), [("2025-09-11", "1.70")])
        with self.assertRaises(ValueError):
            read_vintage(csv.replace("20250912", "20261210"), "2025-09-12", "2025-08-23")
        with self.assertRaises(ValueError):
            read_vintage(csv.replace("2025-09-11", "2025-09-15"), "2025-09-12", "2025-08-23")
        dates = pd.bdate_range(end="2025-09-11", periods=6).strftime("%Y-%m-%d")
        observations = list(zip(dates, ["1.60", "1.61", "1.62", "1.65", "1.65", "1.70"]))
        facts, state = yield_shock({"observations": observations}, "2025-09-15")
        self.assertEqual((facts["yield_change_pp"], state), (.1, "eligible"))
        self.assertEqual(yield_shock({"observations": observations}, "2025-09-24")[1], "stale_or_future_observation")

    def test_petroleum_sources_require_dated_commercial_stocks_and_reconciled_change(self):
        sample = ('"STUB_1","10/3/2025","9/26/2025","Difference"\n'
                  '"Crude Oil","827.246","823.246","4.000"\n'
                  '"Commercial (Excluding SPR)","420.261","416.546","3.715"')
        self.assertEqual(numeric_table(sample, "2025-10-08")["change_million_bbl"], 3.715)
        with self.assertRaises(ValueError):
            numeric_table(sample.replace("3.715", "7.000"), "2025-10-08")

    def test_oil_signal_ignores_future_news_and_rejects_late_or_missing_weeks(self):
        days = pd.date_range("2025-07-02", periods=9, freq="7D")
        rows = {d.strftime("%Y-%m-%d"): {"modified_ms": 1, "week_ending": (d - pd.Timedelta(days=5)).strftime("%Y-%m-%d"),
                                        "change_million_bbl": float(i)} for i, d in enumerate(days)}
        day = "2025-08-13"
        watch = at_local(day, "11:00", "America/New_York")
        facts, state = oil_news(rows, day, watch)
        self.assertEqual((state, facts["surprise_million_bbl"]), ("eligible", 3.5))
        rows["2025-08-20"]["change_million_bbl"] = -999
        self.assertEqual(oil_news(rows, day, watch)[0], facts)
        rows[day]["modified_ms"] = watch * 60_000 + 1
        self.assertEqual(oil_news(rows, day, watch)[1], "missing_or_late_vintage")
        rows[day]["modified_ms"] = 1
        rows["2025-08-06"]["week_ending"] = "2025-07-25"
        self.assertEqual(oil_news(rows, day, watch)[1], "incomplete_inventory_weeks")

    def test_dated_editions_accept_both_vendor_boolean_encodings(self):
        base = {field: "" for field in FIELDS}
        base.update({"Action type": "NEWT", "Event type": "TRAD", "UPI FISN": "NA/O Van Put EUR USD",
                     "Event timestamp": "2025-09-10T12:01:00Z", "Execution Timestamp": "2025-09-10T12:00:00Z",
                     "First exercise date": "2025-09-12", "Expiration Date": "2025-09-12",
                     "Strike price currency/currency pair": "EUR/USD", "Strike price notation": "1",
                     "Strike Price": "1.18", "Notional currency-Leg 1": "EUR", "Notional amount-Leg 1": "50000000"})
        rows = [{**base, "Dissemination Identifier": str(i), "Package indicator": value}
                for i, value in enumerate(("false", "FALSE", "true", "TRUE", ""))]
        with tempfile.TemporaryDirectory() as tmp, patch("standalone_signals.CACHE", Path(tmp)):
            directory = Path(tmp) / "fx-options"
            directory.mkdir()
            path = directory / "edition.zip"
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("edition.csv", pd.DataFrame(rows).to_csv(index=False))
            _, prints = edition({"filename": path.name, "sha256": checksum(path),
                                 "modified_ms": pd.Timestamp("2025-09-11", tz="UTC").value // 1_000_000})
        self.assertEqual([row[0] for row in prints], ["0", "1"])

    def test_reports_count_distinct_surviving_originals_and_lower_bound_size(self):
        k=Decimal("1.15")
        rows=[("A","2025-09-10",k,Decimal(30)),("B","2025-09-10",k,Decimal(35)),
              ("C","2025-09-10",k,Decimal(40)),("D","2025-09-11",k,Decimal(100))]
        self.assertEqual(concentrations([(set(),rows),({"B"},[rows[0]])],"2025-09-10"),{k:(2,Decimal(70),["A","C"])})
        self.assertEqual(notional({"Notional currency-Leg 1":"EUR","Notional amount-Leg 1":"50,000,000+"}),Decimal(50000000))


if __name__=="__main__":
    unittest.main()
