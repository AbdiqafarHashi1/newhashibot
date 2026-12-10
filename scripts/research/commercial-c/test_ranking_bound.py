"""Exhaustively compare the ceiling with the shipping arbitration rules on small batches."""
from itertools import groupby, permutations, product
import unittest

from portfolio import select_events
from ranking_bound import FIELDS, RankingSpace, contribution, report


def offer(name, symbol, side, at, net):
    outcomes = {"5": {"net_r": net}, "5_stress": {"net_r": net - .1}, "15_stress": {"net_r": -net}}
    if net == 0:
        outcomes["5"] = {"state": "outside_entry_zone"}
    return {"identity": name, "symbol": symbol, "side": side, "at": at, "score": 0, "outcomes": outcomes}


def explicit_orders(events):
    batches = [tuple(permutations(batch)) for _, batch in groupby(sorted(events, key=lambda e: e["at"]), key=lambda e: e["at"])]
    for timeline in product(*batches):
        ranked = [dict(e, score=-i) for batch in timeline for i, e in enumerate(batch)]
        kept, _ = select_events(ranked)
        yield {key: sum(contribution(e)[key] for e in kept) for key in FIELDS}


class RankingBounds(unittest.TestCase):
    def test_all_objectives_match_all_permutations_and_later_cooldowns(self):
        events = [offer("a", "EURUSD", 1, 0, -1), offer("b", "GBPUSD", 1, 0, 1.5),
                  offer("c", "XAUUSD", -1, 0, .25), offer("d", "AUDJPY", 1, 0, 0),
                  offer("e", "EURUSD", -1, 15, 2), offer("f", "XAGUSD", -1, 15, -.5),
                  offer("g", "EURUSD", 1, 60, 1), offer("h", "USDJPY", 1, 74, -.25),
                  offer("i", "GBPCHF", 1, 180, -1), offer("j", "AUDJPY", -1, 300, 1)]
        reference = list(explicit_orders(events))
        expected = lambda f: max(f(x) for x in reference)
        bound = report([RankingSpace(events)], 1)
        for key, field in (("maximum_base_net_r", "base_net"), ("maximum_stress_5_net_r", "stress_5"),
                           ("maximum_stress_15_net_r", "stress_15"), ("maximum_fills", "fills")):
            self.assertAlmostEqual(bound[key], expected(lambda x: x[field]))
        self.assertAlmostEqual(bound["maximum_win_rate"]["maximum"], expected(lambda x: x["wins"] / x["fills"]))
        self.assertAlmostEqual(bound["maximum_profit_factor"]["maximum"], expected(lambda x: x["gain"] / x["loss"]))
        self.assertAlmostEqual(bound["maximum_wins_above_65_percent_hurdle"], expected(lambda x: x["wins"] - .65 * x["fills"]))
        self.assertAlmostEqual(bound["maximum_gain_r_above_1_5_pf_hurdle"], expected(lambda x: x["gain"] - 1.5 * x["loss"]))

    def test_cannot_skip_a_compatible_loser_or_extend_cooldown_at_sixty(self):
        events = [offer("a", "EURUSD", 1, 0, 1), offer("b", "GBPJPY", 1, 0, -2),
                  offer("c", "EURUSD", -1, 59, 9), offer("d", "EURUSD", -1, 60, -3)]
        space = RankingSpace(events)
        self.assertEqual(space.contested_times, 0)
        self.assertEqual(space.optimize("base_net"), (-4, 0))
        self.assertEqual(space.optimize("fills"), (3, 0))

    def test_pooled_ratios_use_all_denominators(self):
        first = RankingSpace([offer("a", "EURUSD", 1, 0, 3), offer("b", "EURUSD", -1, 65, -1)])
        second = RankingSpace([offer("c", "EURUSD", 1, 0, -1), offer("d", "GBPJPY", -1, 65, -1)])
        bound = report([first, second], 2)
        self.assertEqual(bound["maximum_profit_factor"]["maximum"], 1.)
        self.assertEqual(bound["maximum_win_rate"]["maximum"], .25)


if __name__ == "__main__":
    unittest.main()
