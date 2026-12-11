"""Regression checks for profit-based selection, realized-month attribution and causal admission."""
import unittest
from copy import deepcopy

from panel import HOUR, stamp
from profit_first import admission, calendars, economics, metrics, prepared, realized_risk


class ProfitFirst(unittest.TestCase):
    def test_winning_percentage_is_not_a_gate(self):
        metrics = dict(closed_per_day=4.5, profit_factor=1.6, expectancy_r=.12, monthly_r={"a":1,"b":3},
                       win_rate=.45, closed_drawdown_r=8., worst_loss_streak_r=3.)
        row = dict(families=["a"], discovery=metrics.copy(), december=metrics.copy())
        original = economics(row)
        self.assertFalse(original[0])
        row["december"]["win_rate"] = .75
        self.assertEqual(economics(row), original)

    def test_realized_drawdown_and_losing_runs(self):
        metrics = realized_risk([2,-1,-2,1,-3,0,-1])
        self.assertEqual(metrics["longest_loss_streak"], 2)
        self.assertEqual(metrics["worst_loss_streak_r"], 3)
        self.assertEqual(metrics["closed_drawdown_r"], 6)

    def test_admission_uses_immediate_public_reference(self):
        def row(at, symbol, side, until, family="a"):
            return dict(at=at,symbol=symbol,side=side,family=family,arrivals={"0":{"until":until}, "15":{"until":0}})
        rows = [row(0,"BTC",1,3*HOUR),row(0,"ETH",1,HOUR),row(0,"ETH",-1,HOUR),
                row(HOUR,"BTC",-1,2*HOUR),row(HOUR,"ETH",1,2*HOUR),row(3*HOUR,"BTC",1,4*HOUR)]
        self.assertEqual(admission(rows,["a"]), [rows[i] for i in (0,2,4,5)])

    def test_credit_on_exit_day_and_do_not_realize_cutoff(self):
        days = calendars("2026-01-01","2026-03-01")
        until = stamp("2026-01-31")+22*HOUR
        row = dict(id="a", at=until-2*HOUR, family="a", arrivals={"15":dict(
            until=until, gross_r=1.5, funding_r=.1, side_notional_r=100., status="target")})
        last = stamp("2026-03-01") - 3*HOUR
        pending = deepcopy(row)
        pending["id"] = "b"
        pending["arrivals"]["15"]["until"] = last
        tape = dict(rows=[row,pending], start=days[0], end_exclusive="2026-03-01", last=last)
        prepared(tape)
        m = metrics(tape["rows"], days, details=True)
        self.assertEqual(m["completed"], 1)
        self.assertEqual(m["monthly_r"], {"2026-01":0., "2026-02":1.25})
        self.assertEqual(m["statuses"], {"target":1,"open_at_cutoff":1})
