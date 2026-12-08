from unittest import TestCase

from crypto_prop_2step_signals import DONCHIAN, FVG, Signal
from crypto_prop_recovery import FundedBetaBucket, RecoveryCampaign
from test_crypto_prop_ten_coin import TIME, fixture


def account(stage='PHASE_1', cls=RecoveryCampaign):
    case = cls(fixture(), {}, {}, TIME, TIME+3600, stage)
    case.month, case.day = '2025-01', TIME//86400
    return case


class RecoveryTests(TestCase):
    def test_bucket_keeps_one_alt_and_two_total_during_evaluation(self):
        for stage, risk in (('PHASE_1', 1.35), ('PHASE_2', 1.20)):
            case = account(stage)
            quotes, marks = case.tape.prices(TIME)
            case.enter(Signal('SOLUSDT', FVG, 1, 97.), quotes, marks)
            case.enter(Signal('XRPUSDT', FVG, -1, 103.), quotes, marks)
            case.enter(Signal('ETHUSDT', FVG, 1, 97.), quotes, marks)
            case.enter(Signal('BTCUSDT', FVG, 1, 97.), quotes, marks)
            self.assertEqual(set(case.positions), {'SOLUSDT', 'ETHUSDT'})
            self.assertEqual(case.counters['beta_bucket_rejections'], 1)
            self.assertEqual([x['risk_target_pct'] for x in case.entries], [risk, risk])
        case = account()
        quotes, marks = case.tape.prices(TIME)
        for symbol in ('BTCUSDT', 'ETHUSDT'):
            case.enter(Signal(symbol, FVG, 1, 97.), quotes, marks)
        self.assertEqual(set(case.positions), {'BTCUSDT', 'ETHUSDT'})

    def test_funded_bucket_applies_only_in_sensitivity_run(self):
        for cls, count in ((RecoveryCampaign, 2), (FundedBetaBucket, 1)):
            case = account('FUNDED', cls)
            quotes, marks = case.tape.prices(TIME)
            for symbol in ('SOLUSDT', 'XRPUSDT'):
                case.enter(Signal(symbol, FVG, 1, 97.), quotes, marks)
            self.assertEqual(len(case.positions), count)

    def test_throttle_threshold_and_equity_recovery(self):
        case = account('FUNDED')
        case.observe(26000., TIME)
        case.observe(25090., TIME)
        self.assertFalse(case.reduced)
        case.observe(25089.99, TIME, peak=False)
        self.assertTrue(case.reduced)
        self.assertEqual(case.risk_fraction(case.last_equity), .004)
        case.observe(25609.99, TIME)
        self.assertTrue(case.reduced)
        case.observe(25610., TIME)
        self.assertFalse(case.reduced)
        self.assertEqual(case.risk_events[-1]['reason'], 'EQUITY_RECOVERY')
        self.assertEqual(case.risk_fraction(case.last_equity), .0065)

    def test_two_whole_net_wins_reset_and_require_a_fresh_crossing(self):
        case = account('FUNDED')
        case.observe(24000., TIME)
        quotes, marks = case.tape.prices(TIME)

        def enter():
            case.enter(Signal('BTCUSDT', DONCHIAN, 1, 2., True), quotes, marks)

        enter()
        case.exit('BTCUSDT', 103., TIME, 'TP1_HALF', fraction=.5)
        self.assertEqual(case.win_streak, 0)
        case.exit('BTCUSDT', 101., TIME, 'STOP')
        self.assertEqual(case.win_streak, 1)
        enter()
        case.exit('BTCUSDT', 99., TIME, 'STOP')
        self.assertEqual(case.win_streak, 0)
        enter()
        case.exit('BTCUSDT', 101., TIME, 'STOP')
        self.assertEqual(case.win_streak, 1)
        case.observe(24300., TIME)
        case.observe(24000., TIME)
        enter()
        case.exit('BTCUSDT', 101., TIME, 'STOP')
        self.assertFalse(case.reduced)
        self.assertEqual(case.risk_events[-1]['reason'], 'TWO_CLOSED_WINS')
        case.observe(24000., TIME)
        self.assertFalse(case.reduced)
        case.observe(24125., TIME)
        case.observe(24124.99, TIME)
        self.assertTrue(case.reduced)

    def test_closed_balance_payout_ignores_open_gains_and_translates_peak(self):
        case = account('FUNDED')
        quotes, marks = case.tape.prices(TIME)
        case.enter(Signal('BTCUSDT', FVG, 1, 97.), quotes, marks)
        case.payout({'BTCUSDT': {'o': 140.}}, 'o', TIME)
        self.assertEqual(len(case.payouts), 0)
        self.assertIn('BTCUSDT', case.positions)
        case.exit('BTCUSDT', 100., TIME, 'MANUAL')
        case.balance = 26050.
        case.month_net = 800.
        case.payout(quotes, 'o', TIME)
        self.assertEqual(case.payouts[0]['gross'], 1050.)
        self.assertEqual(case.balance, 25000.)
        self.assertEqual(case.peak, 25000.)

    def test_month_end_pays_booked_current_month_even_with_balance_below_start(self):
        case = account('FUNDED')
        quotes, _ = case.tape.prices(TIME)
        case.balance, case.month_net = 24800., 600.
        case.payout(quotes, 'c', TIME, month_end=True)
        self.assertEqual(case.payouts[0]['trigger'], 'MONTH_END')
        self.assertEqual(case.payouts[0]['gross'], 600.)
        self.assertEqual(case.balance, 24200.)
