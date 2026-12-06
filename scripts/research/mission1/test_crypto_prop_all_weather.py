from io import BytesIO
from functools import partial
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from crypto_prop_all_weather import CAPITAL, H, RANGE, AllWeatherAccount, range_bounces, load
from crypto_prop_paper_worker import advance, relay_alerts, telegram_update

advance = partial(advance, historical=True)


class AllWeatherTests(unittest.TestCase):
    def test_payout_anchor_recovers_deficit_without_discarding_a_higher_start(self):
        account = object.__new__(AllWeatherAccount)
        for start, expected in ((24_200, 26_300), (25_000, 26_300), (26_000, 27_352)):
            account.cycle = SimpleNamespace(reference=start)
            self.assertAlmostEqual(account.funded_target_reference() * 1.052, expected)
        account.cycle = SimpleNamespace(reference=24_200)
        account.floor_armed = True
        self.assertAlmostEqual(account.monthly_floor(), 25_250)

    def test_h_respects_its_sizing_and_harvest_overrides(self):
        account = object.__new__(AllWeatherAccount)
        account.phase = 'PHASE_1'
        account.positions = {}
        account.limits = {'correlated_open_risk_pct': 2}
        account.first_target_at = None
        h = {'strategy_id': RANGE}
        self.assertEqual(account.signal_risk_dollars(h, CAPITAL-1), 125)
        self.assertEqual(account.signal_risk_dollars(h, CAPITAL), 250)
        self.assertEqual(account.signal_risk_dollars(h, 26_000), 250)
        account.first_target_at = 1
        account.target_entry_days = 3
        self.assertEqual(account.signal_risk_dollars(h, 26_000), 37.50)

    def test_h_requires_low_adx_recovery_and_blocked_g(self):
        hourly = [dict(t=i*H,o=100,c=100,l=98,h=102,v=100) for i in range(22)]
        hourly[-2].update(l=90,c=98)
        hourly[-1].update(o=98,c=99)
        decision = 22 * H
        with patch('crypto_prop_all_weather.rsi', return_value=[22]*22), \
             patch('crypto_prop_all_weather.atr', return_value=[2]*22), \
             patch('crypto_prop_all_weather.ema_cross_counts', return_value={decision:4}), \
             patch('crypto_prop_all_weather.RegimeRouter.known_adx', return_value=19) as adx_value:
            result = list(range_bounces('BTCUSDT',hourly,[],decision,decision+1))
            self.assertEqual(len(result),1)
            self.assertEqual(result[0]['side'],1)
            self.assertAlmostEqual(result[0]['stop'],95.6)
            adx_value.return_value = 20
            self.assertEqual(list(range_bounces('BTCUSDT',hourly,[],decision,decision+1)), [])


class EndToEndPaperTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data, _, _ = load('NOVEMBER', symbols=None)
        cls.receipt = json.loads((Path(__file__).resolve().parents[3]/
                                  'docs/research/crypto-prop-all-weather-20261205/receipt.json').read_bytes())

    def test_restarts_target_protection_and_authorized_next_month_request(self):
        data = self.data
        target = self.receipt['scopes']['NOVEMBER']['cases']['EGH:FUNDED:stress']['payout_months'][0]
        at = target['target_at']
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'bot_state.json'
            kwargs = dict(owner_id=100, chat_id=200, expected_secret='hook-secret', presented_secret='hook-secret')
            update = dict(update_id=1,message={'from':{'id':100},'chat':{'id':200},'text':'/unlock_next_month'})
            advance(path, data, 'paper-1', 'FUNDED_MONTHLY', at-2*H)
            result = advance(path, data, 'paper-1', 'FUNDED_MONTHLY', at)
            self.assertTrue(result['dry_run'])
            self.assertFalse(result['account']['positions'])
            self.assertEqual(result['account']['cycle']['target_at'], at)
            self.assertAlmostEqual(result['account']['balance'], target['booked_at_lock'])
            openings = [event for event in result['outbox'] if event['kind']=='OPEN']
            self.assertTrue(any(e['protection']=='STOP_AND_TARGET' and e['take_profit'] for e in openings))
            self.assertTrue(any(e['protection']=='TRAIL_AND_STOP' and e['take_profit'] is None for e in openings))
            self.assertEqual(advance(path,data,'paper-1','FUNDED_MONTHLY',at)['outbox'],result['outbox'])
            with self.assertRaises(PermissionError):
                telegram_update(path,update,**dict(kwargs,presented_secret='bad'))
            self.assertFalse(telegram_update(path,dict(update,message=dict(update['message'],**{'from':{'id':99}})),**kwargs))
            self.assertTrue(telegram_update(path,update,**kwargs))
            self.assertFalse(telegram_update(path,update,**kwargs))
            saved = json.loads(path.read_bytes())
            self.assertEqual(saved['reset_from_month'],'2026-11')
            self.assertEqual(saved['account']['cycle']['target_at'],at)
            with self.assertRaises(ValueError):
                advance(path,data,'paper-1','FUNDED_MONTHLY',at,dry_run=False)
            sent = []
            def mock_send(request, timeout):
                sent.append(json.loads(request.data))
                return BytesIO(b'{"ok": true}')
            relay_alerts(path,'test-only',200,transport=mock_send)
            self.assertTrue(any('PAYOUT_LOCK' in alert['text'] for alert in sent))
            self.assertFalse(json.loads(path.read_bytes())['outbox'])

    def test_next_month_command_never_unlocks_early_and_rolls_to_actual_equity(self):
        data, _, _ = load('HISTORY', symbols=None)
        case = self.receipt['scopes']['HISTORY']['cases']['EGH:FUNDED:stress']
        may, june, *_ = case['payout_months']
        from datetime import datetime, timezone
        june_start = int(datetime(2025,6,1,tzinfo=timezone.utc).timestamp()*1000)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'bot_state.json'
            advance(path,data,'paper-3','FUNDED_MONTHLY',may['target_at'])
            self.assertTrue(telegram_update(path,dict(update_id=2,message={
                'from':{'id':3},'chat':{'id':4},'text':'/unlock_next_month'}),
                expected_secret='test',presented_secret='test',owner_id=3,chat_id=4))
            before = advance(path,data,'paper-3','FUNDED_MONTHLY',june_start-1)
            self.assertEqual(before['account']['cycle']['target_at'],may['target_at'])
            after = advance(path,data,'paper-3','FUNDED_MONTHLY',june_start)
            self.assertIsNone(after['account']['cycle']['target_at'])
            self.assertEqual(after['account']['cycle']['key'],'2025-06')
            self.assertAlmostEqual(after['account']['cycle']['reference'],june['start_equity'])
            self.assertTrue(any(e['kind']=='NEXT_MONTH_RESET' for e in after['outbox']))

    def test_challenge_runs_harvest_and_matches_final_booked_equity(self):
        data = self.data
        case = self.receipt['scopes']['NOVEMBER']['cases']['EGH:PHASE_1:stress']
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'bot_state.json'
            first = advance(path,data,'paper-2','PHASE_1',case['first_equity_target_at'])
            self.assertTrue(any(e['kind']=='HARVEST_STARTED' for e in first['outbox']))
            result = advance(path,data,'paper-2','PHASE_1',case['final_lock_at'])
            self.assertEqual(result['account']['final_active_days'],5)
            self.assertAlmostEqual(result['account']['balance'],CAPITAL*(1+case['net_pct_if_closed_at_terminal_quote']/100))
            self.assertTrue(any(e['kind']=='CHALLENGE_LOCK' for e in result['outbox']))


if __name__ == '__main__':
    unittest.main()
