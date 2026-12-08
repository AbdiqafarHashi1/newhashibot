from unittest import TestCase
from unittest.mock import patch

from crypto_prop_2step_campaign import CAPITAL, TAKER
from crypto_prop_2step_data import HOUR, MONTHS, SYMBOLS, epoch, monthly_end, validate_variable_funding
from crypto_prop_2step_signals import DAY, DONCHIAN, FVG, Signal
from crypto_prop_ten_coin import PULLBACK, TenCoinCampaign, evaluation_stats, pullbacks
from test_crypto_prop_2step_campaign import TIME, bar, fixture


def account(stage='PHASE_1', tape=None):
    case = TenCoinCampaign(tape or fixture(), {}, {'BTCUSDT': {TIME: 1.}},
                           TIME, TIME+DAY, stage)
    case.day = TIME//DAY
    case.month = '2025-01'
    return case


class TenCoinTest(TestCase):
    def test_c2_partial_allocates_costs_then_trails_the_remaining_half(self):
        case = account(tape=fixture(funding=.001))
        prices, marks = case.tape.prices(TIME)
        case.enter(Signal('BTCUSDT', DONCHIAN, 1, 2., True), prices, marks)
        p = case.positions['BTCUSDT']
        original_quantity, target = p.quantity, p.target
        case.fund(marks)
        original_funding = p.carry
        case.interval_exits({'BTCUSDT': bar(TIME, h=target+.25)}, TIME+HOUR)
        self.assertEqual(case.trades[0]['reason'], 'TP1_HALF')
        self.assertAlmostEqual(p.quantity, original_quantity/2)
        self.assertEqual(p.target, None)
        self.assertTrue(p.protected)
        self.assertGreater(p.stop, p.entry)
        self.assertAlmostEqual(case.trades[0]['funding'], original_funding/2)
        case.exit('BTCUSDT', p.stop, TIME+2*HOUR, 'TRAIL_STOP')
        self.assertAlmostEqual(sum(trade['net'] for trade in case.trades), case.balance-CAPITAL)
        self.assertAlmostEqual(sum(trade['quantity'] for trade in case.trades), original_quantity)
        self.assertAlmostEqual(sum(trade['funding'] for trade in case.trades), original_funding)
        self.assertAlmostEqual(sum(trade['fees'] for trade in case.trades), sum(
            (trade['entry']+trade['exit'])*trade['quantity']*TAKER for trade in case.trades
        ))

    def test_hourly_stop_precedes_tp1_and_fixed_targets_do_not_ratchet(self):
        case = account()
        prices, marks = case.tape.prices(TIME)
        case.enter(Signal('BTCUSDT', DONCHIAN, 1, 2., True), prices, marks)
        case.interval_exits({'BTCUSDT': bar(TIME, h=105., l=97.)}, TIME+HOUR)
        self.assertEqual([trade['reason'] for trade in case.trades], ['STOP'])
        for engine in (FVG, PULLBACK):
            case.enter(Signal('BTCUSDT', engine, -1, 103.), prices, marks)
            position = case.positions['BTCUSDT']
            self.assertAlmostEqual(position.target, position.entry-1.35*position.distance)
            case.interval_exits({'BTCUSDT': bar(TIME, l=position.target+.01)}, TIME+HOUR)
            self.assertEqual(position.stop, 103.)
            case.interval_exits({'BTCUSDT': bar(TIME, l=position.target-.01)}, TIME+HOUR)
            self.assertEqual(case.trades[-1]['reason'], 'TARGET')

    def test_risk_steps_and_daily_limit_use_marked_equity_and_balance_snapshot(self):
        case = account('FUNDED')
        for equity, risk in ((25000., .0065), (24375., .0065), (24374.99, .0035),
                             (23875., .0035), (23874.99, .002)):
            self.assertEqual(case.risk_fraction(equity), risk)
        for stage, risk in (('PHASE_1', .02), ('PHASE_2', .0175)):
            self.assertEqual(account(stage).risk_fraction(23000.), risk)
        case.day_open = 26000.
        case.observe(24700., TIME)
        self.assertIsNone(case.failure)
        case.observe(24699.99, TIME)
        self.assertEqual(case.failure, 'DAILY_LOSS')
        case = account('FUNDED')
        case.day_open = 23500.
        case.observe(22499.99, TIME)
        self.assertEqual(case.failure, 'STATIC_LOSS')

    def test_payout_uses_liquidatable_gains_midmonth_and_booked_gains_at_boundary(self):
        case = account('FUNDED')
        prices, marks = case.tape.prices(TIME)
        case.enter(Signal('BTCUSDT', FVG, 1, 97.), prices, marks)
        quotes = {'BTCUSDT': bar(TIME, o=130., h=130., c=130.)}
        case.payout(quotes, 'o', TIME+HOUR)
        self.assertEqual(case.payouts[0]['trigger'], 'MIDMONTH_4PCT')
        self.assertGreater(case.payouts[0]['gross'], 1000.)
        self.assertFalse(case.positions)
        self.assertAlmostEqual(case.balance, CAPITAL)
        month_end = epoch('2025-02-01')
        late = account('FUNDED')
        late.book(600., 'price_pnl')
        late.payout(prices, 'c', month_end)
        self.assertFalse(late.payouts)
        late.payout(prices, 'c', month_end, month_end=True)
        late.payout(prices, 'c', month_end, month_end=True)
        self.assertEqual(len(late.payouts), 1)
        self.assertEqual(late.payouts[0]['month'], '2025-01')
        self.assertEqual(late.payouts[0]['trigger'], 'MONTH_END')
        self.assertEqual(late.payouts[0]['cash80'], 480.)
        self.assertEqual(late.monthly['gross_debit'], 600.)

    def test_hourly_month_boundary_pays_old_month_before_new_entries(self):
        boundary = epoch('2025-02-01')
        tape = fixture()
        for kind in (tape.trade, tape.mark):
            for symbol in SYMBOLS:
                for at in (boundary-HOUR, boundary):
                    kind[symbol][at] = bar(at)
        case = account('FUNDED', tape)
        case.signals = {boundary: [Signal('BTCUSDT', FVG, 1, 97.)]}
        case.book(600., 'price_pnl')
        case.step(boundary-HOUR)
        self.assertEqual(case.payouts[0]['trigger'], 'MONTH_END')
        self.assertEqual(case.payouts[0]['at'], boundary)
        self.assertEqual(case.payouts[0]['month'], '2025-01')
        case.step(boundary)
        self.assertEqual(case.month, '2025-02')
        self.assertIn('BTCUSDT', case.positions)
        self.assertEqual(len(case.payouts), 1)

    def test_payout_preserves_static_floor_and_never_pays_after_failure(self):
        case = account('FUNDED')
        prices, _ = case.tape.prices(TIME)
        case.day_open = 22500.
        case.balance = 22000.
        case.book(600., 'price_pnl')
        case.payout(prices, 'c', TIME, month_end=True)
        self.assertFalse(case.payouts)
        self.assertFalse(case.locked)
        case.failure = 'DAILY_LOSS'
        case.balance = 26000.
        case.book(500., 'price_pnl')
        case.payout(prices, 'c', TIME)
        self.assertFalse(case.payouts)

    def test_c6_uses_only_completed_h4_and_immediate_confirming_h1(self):
        start = TIME
        for side in (1, -1):
            for confirmed_adx in (21.99, 22., 25.):
                with self.subTest(side=side, adx=confirmed_adx):
                    rows = [bar(start+i*HOUR, o=100.+side, h=102., l=98., c=100.+side)
                            for i in range(207)]
                    previous = dict(t=start+205*HOUR, o=101., h=102., l=99., c=101., v=100.)
                    trigger = dict(t=start+206*HOUR, o=101., h=105., l=100., c=104., v=140.)
                    if side < 0:
                        for row in (previous, trigger):
                            row['o'], row['h'], row['l'], row['c'] = (
                                200.-row['o'], 200.-row['l'], 200.-row['h'], 200.-row['c']
                            )
                    rows[-2:] = previous, trigger
                    with patch('crypto_prop_ten_coin.ema', side_effect=lambda values, period:
                               [100. if period == 20 else 100.-side]*len(values)), patch(
                                   'crypto_prop_ten_coin.atr', return_value=[2.]*len(rows)), patch(
                                   'crypto_prop_ten_coin.adx', return_value=[confirmed_adx]*51):
                        expected = [(start+207*HOUR, Signal('BTCUSDT', PULLBACK, side, 100.-side*3.2))]
                        self.assertEqual(list(pullbacks('BTCUSDT', rows)), expected if confirmed_adx >= 22. else [])
                        rows[-1]['v'] = 150.
                        self.assertEqual(list(pullbacks('BTCUSDT',rows,quality='strict_adx25_vol1.5')), [])
                        rows[-1]['v'] = 150.01
                        self.assertEqual(list(pullbacks('BTCUSDT',rows,quality='strict_adx25_vol1.5')),
                                         expected if confirmed_adx >= 25. else [])

    def test_funding_clock_can_switch_to_archived_four_hour_carry(self):
        start = epoch(MONTHS[0]+'-01')
        end = monthly_end(MONTHS[-1])
        event_times = list(range(start, end-8*HOUR, 8*HOUR))
        calendar = {at: (8., .0001) for at in event_times}
        calendar.update({end-8*HOUR: (4., .0001), end-4*HOUR: (4., .0001)})
        validate_variable_funding('SUIUSDT', calendar)
        del calendar[event_times[1]]
        with self.assertRaisesRegex(ValueError, 'funding gap'):
            validate_variable_funding('SUIUSDT', calendar)

    def test_completion_after_90_and_data_end_pending_are_distinct(self):
        tested = []
        for phase_count, failure in ((2, None), (1, None), (0, 'DAILY_LOSS')):
            case = account()
            case.end = TIME
            case = case.run()
            case['phases'] = [{'passed_at': TIME+offset*DAY} for offset in (30, 94)[:phase_count]]
            case['failure'] = failure
            tested.append(case)
        summary = evaluation_stats(tested)
        self.assertEqual(summary['full_passes'], 1)
        self.assertEqual(summary['full_passes_within_90_days'], 0)
        self.assertEqual(summary['median_full_days'], 94.)
        self.assertEqual(summary['still_open_at_data_end'], 1)
        self.assertEqual(summary['unpassed_breaches'], {'DAILY_LOSS': 1})
