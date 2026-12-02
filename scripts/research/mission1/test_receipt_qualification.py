import copy
import unittest
from receipt_qualification import diagnose_case, exposure_intervals


class ReceiptQualificationTests(unittest.TestCase):
    def setUp(self):
        self.rows = [dict(position_id="one", strategy_id="s", symbol="A", opened=0,
                          closed=10, net=8., entry=100., initial_stop=99., reason="TARGET"),
                     dict(position_id="two", strategy_id="s", symbol="B", opened=5,
                          closed=15, net=-3., entry=100., initial_stop=101., reason="TERMINAL_CLOSE")]
        self.summary = dict(capital=100., ending_balance=105., closed_decisions=2,
                            lineup="test", risk_pct=1, leverage=10, stress=False,
                            average_hold_minutes=1., close_sampled_drawdown_pct=3.)

    def test_cash_mismatch_fails_closed(self):
        bad = dict(self.summary, ending_balance=106.)
        with self.assertRaisesRegex(ValueError, "CASH_RECONCILIATION"):
            diagnose_case(bad, self.rows, 0, 20)

    def test_split_fills_cannot_be_counted_as_decisions(self):
        bad = dict(self.summary, closed_decisions=3)
        with self.assertRaisesRegex(ValueError, "DECISION_COUNT"):
            diagnose_case(bad, self.rows, 0, 20)
        with self.assertRaisesRegex(ValueError, "DUPLICATE_DECISION"):
            diagnose_case(bad, self.rows + [self.rows[0]], 0, 20)

    def test_positive_net_does_not_hide_one_winner_dependence(self):
        result = diagnose_case(self.summary, self.rows, 0, 20)
        self.assertEqual(result["net_money"], 5)
        self.assertEqual(result["fixed_path_remove_best_winners"]["3"]["remaining_net_money"], -3)
        self.assertEqual(result["worst_leave_one_symbol_out_net_money"], -3)
        self.assertEqual(result["naturally_closed"]["net_money"], 8)
        self.assertEqual(result["terminal_closed"]["net_money"], -3)
        self.assertEqual(result["side_contributions_inferred_from_initial_stop"]["SHORT"]["net_money"], -3)

    def test_overlapping_decisions_and_touching_intervals(self):
        self.assertEqual(exposure_intervals(self.rows, 0, 20),
                         dict(maximum_simultaneous_decisions=2, time_with_any_position_pct=75.))
        touching = [dict(opened=0, closed=10), dict(opened=10, closed=20)]
        self.assertEqual(exposure_intervals(touching, 0, 20),
                         dict(maximum_simultaneous_decisions=1, time_with_any_position_pct=100.))

    def test_invalid_time_nonfinite_and_zero_stop_are_rejected(self):
        for field, value, error in [("closed", 21, "OUTSIDE_PERIOD"), ("net", float("nan"), "NONFINITE"),
                                    ("initial_stop", 100., "ZERO_STOP")]:
            rows = copy.deepcopy(self.rows)
            rows[0][field] = value
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, error):
                diagnose_case(self.summary, rows, 0, 20)

    def test_no_decisions_is_not_a_positive_candidate(self):
        summary = dict(self.summary, ending_balance=100., closed_decisions=0)
        result = diagnose_case(summary, [], 0, 20)
        self.assertEqual(result["net_money"], 0)
        self.assertIsNone(result["worst_leave_one_symbol_out_net_money"])
        self.assertIsNone(result["top_3_winners_pct_of_gross_positive_cash"])


if __name__ == "__main__":
    unittest.main()
