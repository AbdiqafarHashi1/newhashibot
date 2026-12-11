import unittest
from types import SimpleNamespace
import numpy as np

from acquire import read_json
from panel import DAY, FIVE
from signal_mode_inputs import FOLDS, REPORT, SYMBOLS, manifest
from signal_mode_study import ARMS, PRIMARY, select
from strategies import Offer
from subscriber import Geometry, trade


class SignalModeTest(unittest.TestCase):
    def test_inputs_are_pinned_ten_coin_development_only(self):
        self.assertEqual(len(set(SYMBOLS)), 10)
        for fold in FOLDS:
            rows = manifest(fold)["archives"]
            self.assertEqual({r["symbol"] for r in rows}, set(SYMBOLS))
            self.assertLessEqual(max(r["month"] for r in rows), "2026-02")
        for fold in ("final", "2026-12", "spring"):
            with self.assertRaises(ValueError):
                manifest(fold)

    def test_frozen_standalone_selection_permits_a_losing_month(self):
        decision = select()
        self.assertEqual(decision, read_json(REPORT / "selection.json"))
        self.assertIn("basis_shock", decision["families"])
        self.assertEqual(decision["positive_in_both_blocks"], [])
        self.assertEqual(PRIMARY, "5m/8bps")
        self.assertTrue({(5, 15), (15, 8), (15, 15)}.issubset(ARMS))

    def test_exact_price_brackets_survive_arrival_and_costs(self):
        bars = np.tile([100., 100.5, 99.5, 100.], (20, 1))
        bars[2] = [100.2, 102., 100., 101.8]
        tape = SimpleNamespace(start=0, native={"BTCUSDT":bars}, funding={"BTCUSDT":np.zeros(20)})
        offer = Offer(0, "BTCUSDT", 1, 100., 5., 0, "fixture", "", 0)
        plan = Geometry(100., 95., 101.75, 5.)
        cfg = dict(width=1, target=2, hours=1)
        base = trade(tape, offer, cfg, 5, DAY, plan=plan)
        self.assertEqual((base["status"], base["exit"], base["until"]), ("target", 101.75, 3 * FIVE))
        self.assertEqual(trade(tape, offer, cfg, 15, DAY, plan=plan)["status"], "target_before_arrival")
        self.assertAlmostEqual(base["gross_r"] - .0008 * base["side_notional_r"], (1.75 - .0008 * 201.75) / 5)
