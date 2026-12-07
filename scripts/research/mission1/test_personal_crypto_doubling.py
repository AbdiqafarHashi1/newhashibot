from unittest import TestCase

from personal_crypto_doubling import H, Q, WIDTH, reversal, SleeveAccount
from personal_crypto_two_slots import load


class DoublingReversalTest(TestCase):
    history = [{'qv': 100}] * 32
    shock = {'o': 100, 'h': 100.2, 'l': 99.15, 'c': 99.4, 'qv': 160, 'tq': 55}
    confirmation = {'o': 99.4, 'h': 99.9, 'l': 99.3, 'c': 99.8, 'qv': 100, 'tq': 54}

    def test_uses_opposing_native_taker_flow_and_mirrors_short(self):
        long = reversal('BTCUSDT', self.history, self.shock, self.confirmation, H)
        self.assertEqual(long['side'], 1)
        self.assertAlmostEqual(long['target'] - long['reference'], 1.8 * (long['reference'] - long['stop']))
        short_shock = dict(o=100, h=100.85, l=99.8, c=100.6, qv=160, tq=105)
        short_confirm = dict(o=100.6, h=100.7, l=100.1, c=100.2, qv=100, tq=46)
        short = reversal('BTCUSDT', self.history, short_shock, short_confirm, H)
        self.assertEqual(short['side'], -1)
        self.assertIsNone(reversal('BTCUSDT', self.history, self.shock, self.confirmation | {'tq': 50}, H))

    def test_leaves_the_next_swing_boundary_free(self):
        def signal(at):
            return reversal('BTCUSDT', self.history, self.shock, self.confirmation, at)
        self.assertEqual(signal(WIDTH - H)['maximum_hold_ms'], H)
        self.assertIsNone(signal(WIDTH - Q))
        self.assertIsNone(signal(WIDTH))

    def test_entry_rejects_a_gap_and_counts_only_admitted_trades(self):
        data, _, _ = load('HISTORY')
        account = SleeveAccount('COMBINED_2', 10, data)
        at = data['start'] + H
        signal = reversal('BTCUSDT', self.history, self.shock, self.confirmation, at)
        opening = {'BTCUSDT': {'o': 100.5}}
        account.admit(at, opening, signal, {'BTCUSDT': 100.5})
        self.assertEqual(account.blocked['REVERSAL_ENTRY_GAP'], 1)
        self.assertEqual(account.reversal_entries[at // (24 * H)], 0)
