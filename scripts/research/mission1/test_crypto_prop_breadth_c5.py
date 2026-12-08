from unittest import TestCase
from unittest.mock import patch

from crypto_prop_2step_campaign import CAPITAL
from crypto_prop_2step_data import HOUR
from crypto_prop_2step_signals import DAY, DONCHIAN, FVG, Signal
from crypto_prop_breadth_c5 import (
    CHOP, BreadthCampaign, UnthrottledBreadthCampaign, chop_signals,
)
from test_crypto_prop_2step_campaign import TIME, bar, fixture


def account(adx=19.9, stage='PHASE_1', cls=BreadthCampaign):
    run = cls(fixture(), {}, {}, TIME, TIME+DAY, stage, breadth={TIME: adx})
    run.month = '2025-01'
    run.day = TIME//DAY
    return run


class BreadthC5Test(TestCase):
    def test_admission_thresholds_and_symbols(self):
        for adx, chop, breakout in ((19.99, True, False), (20, False, False),
                                    (21.99, False, False), (22, False, True)):
            for engine, allowed in ((CHOP, chop), (DONCHIAN, breakout)):
                with self.subTest(adx=adx, engine=engine):
                    run = account(adx)
                    q, m = run.tape.prices(TIME)
                    signal = Signal('BTCUSDT', engine, 1, 2., True) if engine == DONCHIAN else Signal('BTCUSDT', engine, 1, 97.)
                    run.enter(signal, q, m)
                    self.assertEqual(bool(run.positions), allowed)
        run = account()
        q, m = run.tape.prices(TIME)
        run.enter(Signal('SOLUSDT', CHOP, 1, 97.), q, m)
        self.assertFalse(run.positions)

    def test_c5_releases_both_slots_for_eligible_trend(self):
        run = account()
        q, m = run.tape.prices(TIME)
        for symbol in ('BTCUSDT', 'ETHUSDT'):
            run.enter(Signal(symbol, CHOP, 1, 97.), q, m)
        run.enter(Signal('SOLUSDT', FVG, 1, 97.), q, m)
        run.enter(Signal('BTCUSDT', CHOP, 1, 97.), q, m)
        self.assertEqual(set(run.positions), {'SOLUSDT'})
        self.assertEqual([x['reason'] for x in run.trades], ['C5_RELEASE_FOR_TREND']*2)
        self.assertEqual(run.counters['c5_regime_or_trend_inventory_block'], 1)

    def test_c5_has_fixed_target_no_break_even_and_can_exit_regime(self):
        run = account()
        q, m = run.tape.prices(TIME)
        run.enter(Signal('BTCUSDT', CHOP, 1, 97.), q, m)
        position = run.positions['BTCUSDT']
        self.assertAlmostEqual(position.target, position.entry + 1.65*position.distance)
        run.interval_exits({'BTCUSDT': bar(TIME, h=position.entry + 1.55*position.distance)}, TIME+HOUR)
        self.assertEqual(position.stop, 97.)
        run.breadth[TIME] = 20
        run.opening_stops(q)
        self.assertEqual(run.trades[-1]['reason'], 'C5_REGIME_EXIT')

    def test_risk_hysteresis_strict_thresholds_and_phase_reset(self):
        for stage, normal, protected in (('PHASE_1', .012, .0055),
                                         ('PHASE_2', .011, .0055), ('FUNDED', .006, .003)):
            with self.subTest(stage=stage):
                run = account(stage=stage)
                run.day_open = CAPITAL*.97
                run.observe(CAPITAL*.97, TIME)
                self.assertEqual(run.risk[stage], normal)
                run.observe(CAPITAL*.97-.01, TIME, peak=False)
                self.assertEqual(run.risk[stage], protected)
                run.observe(CAPITAL*.99, TIME)
                run.observe(CAPITAL*.99+.01, TIME, peak=False)
                self.assertTrue(run.throttled)
                run.observe(CAPITAL*.99+.01, TIME)
                self.assertEqual(run.risk[stage], normal)
        run = account()
        run.day_open = CAPITAL*.97
        run.observe(CAPITAL*.97-.01, TIME, peak=False)
        q, _ = run.tape.prices(TIME)
        run.balance = CAPITAL*1.08
        run.advance(q, TIME)
        self.assertEqual(run.stage, 'PHASE_2')
        self.assertFalse(run.throttled)
        control = account(cls=UnthrottledBreadthCampaign)
        control.observe(CAPITAL*.97-.01, TIME, peak=False)
        self.assertFalse(control.throttled)

    def test_c5_signal_requires_immediate_reclaim_with_confirmed_low_adx(self):
        rows = [bar(TIME+i*HOUR) for i in range(80)]
        rows.extend(bar(TIME+i*HOUR, o=100., h=101., l=90., c=91.) for i in range(80, 84))
        rows.extend(bar(TIME+i*HOUR, o=93., h=102., l=92., c=101.) for i in range(84, 88))
        at = TIME+88*HOUR
        with patch('crypto_prop_breadth_c5.rsi', return_value=[50]*20+[24, 50]), patch(
            'crypto_prop_breadth_c5.atr', return_value=[2.]*22
        ):
            self.assertEqual(list(chop_signals('BTCUSDT', rows, {at: 19.5}, TIME, at+HOUR)),
                             [(at, Signal('BTCUSDT', CHOP, 1, 89.))])
            self.assertFalse(list(chop_signals('BTCUSDT', rows, {at: 20}, TIME, at+HOUR)))
