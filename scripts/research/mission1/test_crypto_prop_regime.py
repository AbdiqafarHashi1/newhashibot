from unittest import TestCase
from unittest.mock import patch

from crypto_prop_2step_data import HOUR
from crypto_prop_2step_signals import DAY, DONCHIAN, FVG, Signal
from crypto_prop_regime import BtcRegime, EntryGateOnly, RegimeCampaign
from test_crypto_prop_2step_campaign import TIME, bar, fixture


class Gate:
    open = True

    def allows(self, at):
        return self.open


def account(stage='PHASE_1', cls=RegimeCampaign):
    case = cls(fixture(), {}, {}, TIME, TIME+DAY, stage, regime=Gate())
    case.month, case.day = '2025-01', TIME//DAY
    return case


class RegimeTests(TestCase):
    def test_btc_gate_uses_only_closed_frames_and_inclusive_sma(self):
        rows = [bar(TIME+i*HOUR) for i in range(8*24)]
        with patch('crypto_prop_regime.adx', return_value=[20.]*7+[19.]), patch(
                'crypto_prop_regime.atr', return_value=[1.]*47+[2.]):
            gate = BtcRegime(rows)
        at = TIME+8*DAY
        self.assertEqual(gate.values(at-HOUR), (20., 1., 1.))
        self.assertFalse(gate.allows(at-HOUR))
        self.assertEqual(gate.values(at), (19., 2., 31/30))
        self.assertFalse(gate.allows(at))
        gate.adx[at] = 20.
        self.assertTrue(gate.allows(at))
        self.assertTrue(gate.allows(at+3*HOUR))

    def test_gate_closes_existing_inventory_and_blocks_reentry(self):
        for cls, remaining in ((RegimeCampaign, False), (EntryGateOnly, True)):
            case = account(cls=cls)
            quotes, marks = case.tape.prices(TIME)
            case.enter(Signal('SOLUSDT', FVG, 1, 97.), quotes, marks)
            case.regime.open = False
            case.opening_stops(quotes)
            case.enter(Signal('BTCUSDT', FVG, 1, 97.), quotes, marks)
            self.assertEqual(bool(case.positions), remaining)
            self.assertNotIn('BTCUSDT', case.positions)
            if not remaining:
                self.assertEqual(case.trades[-1]['reason'], 'REGIME_CASH_EXIT')

    def test_negative_complete_positions_count_and_cooldown_expires_on_boundary(self):
        case = account()
        quotes, marks = case.tape.prices(TIME)
        def enter():
            case.enter(Signal('BTCUSDT', DONCHIAN, 1, 2., True), quotes, marks)
        enter()
        case.exit('BTCUSDT', 99., TIME, 'PART', fraction=.50)
        self.assertEqual(case.loss_streak, 0)
        case.exit('BTCUSDT', 99., TIME, 'STOP')
        self.assertEqual(case.loss_streak, 1)
        enter()
        case.exit('BTCUSDT', 101., TIME, 'WIN')
        self.assertEqual(case.loss_streak, 0)
        for _ in range(3):
            enter()
            case.exit('BTCUSDT', 99., TIME, 'STOP')
        self.assertEqual(case.resume_at, TIME+48*HOUR)
        case.at = case.resume_at-HOUR
        # The synthetic fixture aliases its BTC guard candle at the test boundary.
        case.tape.trade['BTCUSDT'][case.resume_at-HOUR] = quotes['BTCUSDT']
        enter()
        self.assertFalse(case.positions)
        case.at = case.resume_at
        enter()
        self.assertIn('BTCUSDT', case.positions)

    def test_phase_transition_clears_losses_and_cooldown(self):
        case = account()
        quotes, _ = case.tape.prices(TIME)
        case.loss_streak = 2
        case.resume_at = TIME+48*HOUR
        case.balance = 27000.
        case.advance(quotes, TIME)
        self.assertEqual(case.stage, 'PHASE_2')
        self.assertEqual(case.resume_at, TIME)
        self.assertEqual(case.loss_streak, 0)
        self.assertEqual(case.risk_fraction(case.balance), .0135)

    def test_funded_bucket_and_strict_absolute_hysteresis(self):
        case = account('FUNDED')
        quotes, marks = case.tape.prices(TIME)
        case.observe(24100., TIME)
        self.assertEqual(case.risk_fraction(24100.), .0055)
        case.observe(24099.99, TIME, peak=False)
        case.enter(Signal('SOLUSDT', FVG, 1, 97.), quotes, marks)
        case.enter(Signal('XRPUSDT', FVG, -1, 103.), quotes, marks)
        self.assertEqual(set(case.positions), {'SOLUSDT'})
        self.assertEqual(case.entries[-1]['risk_target_pct'], .25)
        case.observe(24600., TIME)
        self.assertTrue(case.reduced)
        case.observe(24600.01, TIME, peak=False)
        self.assertTrue(case.reduced)
        case.observe(24600.01, TIME)
        self.assertEqual(case.risk_fraction(24600.01), .0055)

    def test_month_end_uses_two_percent_of_starting_balance(self):
        case = account('FUNDED')
        quotes, _ = case.tape.prices(TIME)
        case.month_net = 499.99
        case.payout(quotes, 'c', TIME, month_end=True)
        self.assertFalse(case.payouts)
        case.month_net = 500.
        case.balance = 24950.
        case.payout(quotes, 'c', TIME, month_end=True)
        self.assertEqual(case.payouts[0]['gross'], 500.)
        self.assertEqual(case.balance, 24450.)
