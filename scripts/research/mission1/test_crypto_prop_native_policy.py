from datetime import datetime, timezone
import json
from pathlib import Path
import tempfile
import unittest

from crypto_prop_idea import CAPITAL, Cycle
from crypto_prop_native_policy import NativeTargetAccount, OUT, load
from crypto_prop_paper_worker import advance, telegram_update


class NativePolicyTests(unittest.TestCase):
    def test_month_floor_and_reset_use_observed_equity(self):
        account = NativeTargetAccount('paper', 'FUNDED', True, {'specs': {}, 'start':0, 'end':1}, {}, ('G',))
        self.assertEqual(account.monthly_floor(), 24625)
        account.cycle = Cycle('2026-05', 26200)
        self.assertAlmostEqual(account.monthly_floor(), 25807)
        account.pending_payout_month = '2026-05'
        self.assertEqual(account.month_open_reference(26500), CAPITAL)
        self.assertIsNone(account.pending_payout_month)
        self.assertTrue(account.awaiting_withdrawal_mark)
        account.pending_payout_month = '2026-05'
        self.assertEqual(account.month_open_reference(24950), 24950)
        self.assertFalse(account.awaiting_withdrawal_mark)

    def test_paper_eg_has_finite_g_targets_and_persists_challenge_lock(self):
        data, _, _ = load('NOVEMBER',symbols=None)
        expected = json.loads((OUT/'receipt.json').read_bytes())['scopes']['NOVEMBER']['cases']['EG_6R:PHASE_1:stress']
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'bot_state.json'
            first = advance(path,data,'native-paper','PHASE_1',expected['first_equity_target_at'])
            g = [e for e in first['outbox'] if e.get('strategy')=='G_SUPERTREND']
            self.assertTrue(g)
            self.assertTrue(all(e['take_profit'] and e['protection']=='STOP_AND_TARGET' for e in g))
            self.assertFalse(any(e.get('strategy')=='H_RANGE_BOUNCE' for e in first['outbox']))
            final = advance(path,data,'native-paper','PHASE_1',expected['final_lock_at'])
            self.assertEqual(final['account']['final_active_days'],5)
            self.assertAlmostEqual(final['account']['balance'], CAPITAL*(1+expected['net_pct_if_closed_at_terminal_quote']/100))

    def test_payout_reset_caps_the_reference_without_crediting_a_second_payout(self):
        data, _, _ = load('HISTORY',symbols=None)
        may = json.loads((OUT/'receipt.json').read_bytes())['scopes']['HISTORY']['cases']['EG_6R:FUNDED:stress']['funded_months'][0]
        june = int(datetime(2025,6,1,tzinfo=timezone.utc).timestamp()*1000)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'bot_state.json'
            prior = advance(path,data,'reset-paper','FUNDED_MONTHLY',may['target_at'])
            self.assertTrue(telegram_update(path,dict(update_id=1,message={
                'from':{'id':10},'chat':{'id':20},'text':'/unlock_next_month'}),
                expected_secret='test',presented_secret='test',owner_id=10,chat_id=20))
            result = advance(path,data,'reset-paper','FUNDED_MONTHLY',june)
            account = result['account']
            self.assertEqual(account['cycle']['reference'],CAPITAL)
            self.assertEqual(account['balance'],prior['account']['balance'])
            self.assertIsNone(account['cycle']['target_at'])
            self.assertTrue(account['awaiting_withdrawal_mark'])


if __name__ == '__main__':
    unittest.main()
