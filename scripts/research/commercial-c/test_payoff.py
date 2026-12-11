"""Economic qualification, settlement order, and non-contiguous risk windows."""
import unittest

from payoff_audit import eligible
from payoff_portfolio import measure, pool
from session_study import SCENARIOS


def trade(identity, date, at, net, settled_at=None):
    clock = at if settled_at is None else settled_at
    outcomes = {}
    for k, _, stress in SCENARIOS:
        outcomes[k] = {"state": "time", "net_r": net - (.1 if stress else 0.),
                       "exit_at": clock, "exit_time_bounds_ms": [clock*60000, clock*60000]}
    return {"identity": identity, "day": date, "at": at, "outcomes": outcomes}


class PayoffQualification(unittest.TestCase):
    def test_half_wins_with_two_to_one_payoff_meets_economics_and_frequency(self):
        days = ["2026-02-09", "2026-03-09"]
        rows = [trade(str(i),days[i//4],29511360+i,2. if i%2 else -1.) for i in range(8)]
        r = measure(rows,days)
        self.assertTrue(r["economic_pass"])
        self.assertTrue(r["four_to_five"])
        self.assertTrue(r["both_stresses_positive_every_month"])
        self.assertEqual(r["scenarios"]["5"]["win_rate"],.5)
        self.assertEqual(r["scenarios"]["5"]["realized_payoff_ratio"],2.)
        self.assertEqual(r["scenarios"]["5"]["longest_losing_run"],1)

    def test_monthly_losses_and_stress_can_each_disqualify_a_profitable_pool(self):
        days = ["2026-02-09","2026-03-09"]
        rows = [trade("first",days[0],29511360,4),trade("second",days[1],29551680,-1)]
        self.assertFalse(measure(rows,days)["economic_pass"])
        rows[1] = trade("second",days[1],29551680,1)
        for e in rows:
            e["outcomes"]["15_stress"]["net_r"] = -1
        self.assertFalse(measure(rows,days)["economic_pass"])

    def test_missing_month_sparse_nomination_and_separated_losing_runs(self):
        months = {m:{"base":{"completed":6,"net_r":2}} for m in ("2026-02","2026-03")}
        row = {"base":{"completed":12,"gross_gain_r":7.5,"gross_loss_r":5,"win_rate":.5},
               "months":months,"stress_5":{"net_r":1}}
        self.assertTrue(eligible(row))
        self.assertFalse(eligible(dict(row,months={})))
        first = [trade("a","2026-02-09",29511360,-1),trade("b","2026-02-09",29511361,-1)]
        second = [trade("c","2026-03-09",29551680,-1)]
        pooled = pool([(["2026-02-09"],first),(["2026-03-09"],second)])
        self.assertEqual(pooled["scenarios"]["5"]["longest_losing_run"],2)
        self.assertEqual(pooled["scenarios"]["5"]["max_closed_drawdown_r"],2)


if __name__ == "__main__":
    unittest.main()
