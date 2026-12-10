import sys
import unittest
from types import SimpleNamespace

import numpy as np
import pandas as pd

from paths import ROOT
from evaluation_replay import HOUR
from pairs import trade
from position_screen import align_snapshots
from spot import classify, venue_scores
from walk_forward import prior_labels
sys.path.insert(0, str(ROOT/"scripts/execution"))
from crypto_prop_stop_budget import available_units, stop_cost


class ResearchTests(unittest.TestCase):
    def test_spot_group_is_keyed_to_original_impulse_and_needs_both_venues(self):
        at = 100*HOUR
        scores = pd.DataFrame([[1.1, 1.2], [-4, -4]], index=[at-3*HOUR, at-HOUR])
        self.assertEqual(classify(scores, at, -1), "confirmed")
        self.assertEqual(classify(scores, at, 1), "divergent")
        scores.iloc[0, 1] = 0
        self.assertEqual(classify(scores, at, -1), "mixed")
        scores.iloc[0, 1] = np.nan
        self.assertEqual(classify(scores, at, -1), "missing")

    def test_one_missing_spot_hour_invalidates_the_venue_lookback(self):
        clock = np.arange(60)*HOUR
        data = pd.DataFrame([(t, v, a, 100+i) for i, t in enumerate(clock)
                             for v in ("coinbase", "binance") for a in ("BTC", "ETH", "SOL")
                             if (i, v, a) != (19, "coinbase", "ETH")], columns=["at", "venue", "asset", "close"])
        scores = venue_scores(data, clock)
        self.assertTrue(np.isfinite(scores.binance.iloc[-1]))
        self.assertTrue(np.isnan(scores.coinbase.iloc[-1]))

    def test_position_snapshots_use_exact_ten_minute_lag(self):
        panel = SimpleNamespace(clock=np.array([0, HOUR]), symbols=["BTCUSDT"])
        rows = pd.DataFrame([[3000, "BTCUSDT", 100, 1, 1], [3600, "BTCUSDT", 999, 1, 1]],
                            columns=["snapshot", "symbol", "oi", "accounts", "top_positions"])
        values = align_snapshots(rows, panel)["oi"]
        self.assertAlmostEqual(values.iloc[0, 0], np.log(100))
        self.assertTrue(np.isnan(values.iloc[1, 0]))

    def test_monthly_fits_purge_delayed_full_horizon(self):
        at = 100*24*HOUR
        clock = at-np.array([85*24, 75, 74, 73, 72, 0])*HOUR
        self.assertEqual(prior_labels(clock, at, 72).tolist(), [False, True, True, False, False, False])

    def test_canceled_hedge_has_no_fill_or_funding(self):
        symbols = ("SOLUSDT", "BTCUSDT")
        bars = {s: {h*HOUR: dict(o=100., h=101., l=99., c=100.) for h in range(6)} for s in symbols}
        bars["SOLUSDT"][HOUR]["l"] = 80.
        tape = SimpleNamespace(trade=bars, mark=bars, funding={s: {} for s in symbols})
        event = dict(at=0, symbol="SOLUSDT", side=1, beta=1., width=5., hedge_width=5.)
        result = trade(tape, event, 3, True, True)
        self.assertEqual([(f[1], f[2]) for f in result["fills"]], [("SOLUSDT", "enter"), ("SOLUSDT", "intrabar-stop")])
        self.assertEqual(result["ended"], 2*HOUR)
        self.assertEqual(result["funding"], 0.)

    def test_surviving_hedge_unwinds_at_next_open_with_both_leg_costs(self):
        bars = {s: {h*HOUR: dict(o=100., h=101., l=99., c=100.) for h in range(6)} for s in ("SOLUSDT", "BTCUSDT")}
        bars["SOLUSDT"][HOUR]["l"] = 80.
        tape = SimpleNamespace(trade=bars, mark=bars, funding={"SOLUSDT": {}, "BTCUSDT": {HOUR: (8, .001)}})
        r = trade(tape, dict(at=0, symbol="SOLUSDT", side=1, beta=1., width=5., hedge_width=5.), 3, False, True)
        self.assertEqual([f[:3] for f in r["fills"]][-2:], [[2*HOUR, "SOLUSDT", "intrabar-stop"], [2*HOUR, "BTCUSDT", "stop"]])
        self.assertGreater(r["funding"], 0.)
        self.assertAlmostEqual(r["gross"]-r["fees"]-r["slippage"]+r["funding"], r["net"])

    def test_budget_reserves_existing_positions_and_never_offsets_them(self):
        args = (25000, 25000, 25000)
        free = available_units(*args, [], 1, 100., 98., 1.)
        less = available_units(*args, [(-1, 20., 100., 102.)], 1, 100., 98., 1.)
        self.assertTrue(0 < less < free)
        self.assertAlmostEqual(free/2, available_units(*args, [], 1, 100., 98., .5))
        self.assertGreater(stop_cost(1, 95, 98), 0.)
        self.assertGreater(stop_cost(-1, 104, 102), 0.)
        self.assertEqual(available_units(23000, 25000, 24500, [], 1, 100., 98., 1.), 0.)
