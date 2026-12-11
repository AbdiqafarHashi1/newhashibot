"""Signal Mode research treats unavailable tape and currency marks as unresolved."""
from types import SimpleNamespace
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import zipfile

import numpy as np
import pandas as pd
from quotes import checksum
from signal_mode_study import SignalPanel
from standalone_study import ordered_price
from ticks import read_ticks


class MissingDataTests(unittest.TestCase):
    def test_empty_verified_tick_window_is_observable_as_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'quotes').mkdir()
            path = root / 'quotes' / 'original.zip'
            with zipfile.ZipFile(path, 'w') as z:
                z.writestr('observed.csv', 'Timestamp,Symbol,Bid,Ask\n2026-02-10T12:00:00.001Z,EURGBP_Raw_Spread,0.84,0.841\n')
            with patch('ticks.CACHE', root):
                ticks = read_ticks('EURGBP', np.array([0, 1000]), dict(
                    url='https://example.test/original.zip', archive_sha256=checksum(path), unique_utc_days_reordered=0))
            self.assertEqual(ticks.shape, (0, 3))

    def test_absent_month_or_conversion_cannot_book_a_result(self):
        panel = SimpleNamespace(months=[], quotes={'EURGBP': pd.DataFrame()}, end=1000, quote_per_usd=lambda *_: float('nan'))
        proposal = dict(key='test', symbol='EURGBP', side=1, at=100, entry=.84, risk=.01, hold=60, target=1)
        self.assertEqual(ordered_price(panel, [proposal], {}), {'EURGBP': 0})
        self.assertEqual({o['state'] for o in proposal['outcomes'].values()}, {'missing_arrival'})
        self.assertTrue(np.isnan(SignalPanel.quote_per_usd(panel, 'GBP', 100)))
