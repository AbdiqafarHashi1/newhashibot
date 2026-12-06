"""Focused no-lookahead, side and taker-cost regressions."""
import gzip
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from cross_venue_quotes import quote_grid, roundtrip


class QuoteReplayTests(unittest.TestCase):
    def test_grid_uses_collector_receipt_and_expires_stale_quote(self):
        with TemporaryDirectory() as directory:
            source = Path(directory) / 'quotes.csv.gz'
            with gzip.open(source, 'wt') as stream:
                stream.write('exchange,symbol,timestamp,local_timestamp,ask_amount,ask_price,bid_price,bid_amount\n')
                stream.write('bybit,BTCUSDT,110,200,10,101,100,10\n')
                stream.write('bybit,BTCUSDT,240,300,10,111,110,10\n')
            quotes = dict(quote_grid(source, 'bybit', 'BTCUSDT', 100, 500, [150, 200, 260, 300], 50))
            self.assertIsNone(quotes[150])
            self.assertEqual(quotes[200][2], 101)
            self.assertIsNone(quotes[260])
            self.assertEqual(quotes[300][2], 111)

    def test_unchanged_market_pays_spread_and_both_taker_fees(self):
        quote = (100, 100, 101, 100, 100)
        for side in (1, -1):
            paid = roundtrip(quote, quote, side, 1000, .00055, 0)
            self.assertLess(paid['net_bps'], paid['gross_bps'])
            self.assertLess(paid['gross_bps'], 0)

    def test_top_level_must_support_entire_size_on_both_sides(self):
        entry = (100, 10, 101, 100, 10)
        exit_ = (200, 10, 102, 101, .01)
        self.assertIsNone(roundtrip(entry, exit_, 1, 100, .00055, 0))


if __name__ == '__main__':
    unittest.main()
