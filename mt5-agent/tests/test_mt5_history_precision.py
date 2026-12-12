"""Provider deal timestamps used by exact baseline and short-duration accounting."""
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import mt5_client as module
from mt5_client import MT5Client


class HistoryPrecisionTests(unittest.TestCase):
    def test_export_retains_provider_milliseconds_and_falls_back_only_when_absent(self):
        fields=dict(ticket=1,order=2,symbol='XAUUSD',type=0,comment='ht:protected-entry',volume=.01,price=2000,
                    profit=1,commission=-.1,swap=0,fee=0,entry=0,position_id=3,time=1800000000)
        rows=[SimpleNamespace(**fields,time_msc=1800000000123,magic=886006),SimpleNamespace(**fields)]
        native=SimpleNamespace(history_deals_get=lambda *args:rows)
        client=MT5Client();client.check_connection=lambda:True
        with patch.object(module,'HAS_MT5',True),patch.object(module,'mt5',native):
            exported=client.get_history()
            turbo_exported=client.gold_turbo_history(1800000000000)
        self.assertEqual([d['time_msc'] for d in exported],[1800000000123,1800000000000])
        self.assertEqual([d['time'] for d in exported],[1800000000,1800000000])
        self.assertIsNotNone(client.last_history_range)
        # Certification must retain the broker's strategy identity and entry
        # comment on both the ordinary sync and local Gold reconciliation path.
        # A missing native magic is unknown (zero), never inferred as HashiBot.
        for deals in (exported,turbo_exported):
            self.assertEqual([d['magic'] for d in deals],[886006,0])
            self.assertEqual([d['comment'] for d in deals],['ht:protected-entry']*2)
            self.assertEqual([d['time_msc'] for d in deals],[1800000000123,1800000000000])


if __name__=='__main__':unittest.main()
