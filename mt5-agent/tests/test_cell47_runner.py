import sys
from datetime import datetime, timezone
from pathlib import Path
from unittest import TestCase

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from cell47_runner import closed_runner_bars, next_runner_stop, validate_runner


class Cell47RunnerTests(TestCase):
    def test_contract_allows_no_time_limit_and_rejects_secondary_tp(self):
        payload=dict(certified=True,cell47_runner=dict(version='cell47-c2/v1',symbol='BTCUSDT'),
                     native_child_orders=[{}],take_profit_1=105,take_profit_2=0)
        self.assertTrue(validate_runner(payload))
        for extra in (dict(maximum_holding_seconds=86400),dict(take_profit_2=110)):
            with self.assertRaisesRegex(RuntimeError,'CELL47_RUNNER_CONTRACT'):
                validate_runner({**payload,**extra})

    def test_atr_excludes_unclosed_h4_candle_and_refuses_gaps(self):
        end=20*14400
        rows=[dict(timeframe='4h',open_time=datetime.fromtimestamp(i*14400,timezone.utc).isoformat(),
                   open=100,high=101 if i<20 else 1_000_000,low=99,close=100) for i in range(21)]
        self.assertEqual(closed_runner_bars(dict(candles=rows),end), (end,2))
        self.assertIsNone(closed_runner_bars(dict(candles=rows[:7]+rows[8:]),end))

    def test_trailing_never_reverses_protection(self):
        self.assertAlmostEqual(next_runner_stop(1,100,10,100,2,.1),105.6)
        self.assertAlmostEqual(next_runner_stop(-1,100,10,100,2,.1),94.4)
        self.assertEqual(next_runner_stop(1,100,10,106,2,.1),106)
