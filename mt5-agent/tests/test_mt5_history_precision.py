"""Provider deal timestamps used by exact baseline and short-duration accounting."""
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import mt5_client as module
from mt5_client import MT5Client


class HistoryPrecisionTests(unittest.TestCase):
    def test_export_retains_provider_milliseconds_and_falls_back_only_when_absent(self):
        fields=dict(ticket=1,order=2,symbol='XAUUSD',type=0,volume=.01,price=2000,
                    profit=1,commission=-.1,swap=0,fee=0,entry=0,position_id=3,time=1800000000)
        rows=[SimpleNamespace(**fields,time_msc=1800000000123),SimpleNamespace(**fields)]
        native=SimpleNamespace(history_deals_get=lambda *args:rows)
        client=MT5Client();client.check_connection=lambda:True
        with patch.object(module,'HAS_MT5',True),patch.object(module,'mt5',native):
            exported=client.get_history()
        self.assertEqual([d['time_msc'] for d in exported],[1800000000123,1800000000000])
        self.assertEqual([d['time'] for d in exported],[1800000000,1800000000])
        self.assertIsNotNone(client.last_history_range)


if __name__=='__main__':unittest.main()
