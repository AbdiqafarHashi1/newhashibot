import csv
import subprocess
import sys
import unittest
from pathlib import Path

from replay import net

HERE = Path(__file__).resolve().parent


class ReplayTest(unittest.TestCase):
    def test_notional_and_funding(self):
        self.assertAlmostEqual(net(100, 110, 1, 8), 900 - 8 * 2.1)

    def test_entry_point_and_bounds(self):
        raw = subprocess.check_output([sys.executable, HERE / 'replay.py'])
        self.assertEqual(raw, (HERE / 'receipt.csv').read_bytes())
        rows = list(csv.DictReader(raw.decode().splitlines()))
        self.assertEqual(len(rows), 32)
        for period in {r['period'] for r in rows}:
            for cost in ('8', '15'):
                arms = {r['delay']: r for r in rows if r['period'] == period and r['cost_bps_side'] == cost}
                for r in arms.values():
                    self.assertEqual(int(r['candidates']) + int(r['inactive']), int(r['days']))
                self.assertLessEqual(float(arms['5_low_net']['net_bps']), float(arms['0']['net_bps']))
                self.assertLessEqual(float(arms['0']['net_bps']), float(arms['5_high_net']['net_bps']))
