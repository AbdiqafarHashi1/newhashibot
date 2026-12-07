from collections import defaultdict
from datetime import date, datetime, timedelta
from unittest import TestCase

from forex_prop_redesign_campaign import CAPITAL, LONDON, eligibility_balance, last_weekday, run
from forex_prop_redesign_signals import Bar, Offer, PathResult, trade_path


class RedesignCampaignTest(TestCase):
    def test_instant_reward_treats_floor_and_consistency_as_separate_checks(self):
        now = datetime(2026, 9, 30, 11, 30, tzinfo=LONDON)
        days = {date(2026,9,i): 500. for i in range(1,7)}
        self.assertIsNone(eligibility_balance(28000,28000,days,True,False,now,now))
        self.assertEqual(eligibility_balance(28000,28000,days,True,True,now,now),1750)
        self.assertEqual(eligibility_balance(28000,28000,days,True,False,now,now,micro=False),None)
        inconsistent = {date(2026,9,1):2100.,date(2026,9,2):900.}
        self.assertIsNone(eligibility_balance(28000,28000,inconsistent,True,True,now,now))
        self.assertIsNone(eligibility_balance(28000,28000,days,True,True,now,now,micro=True))
        diverse = {date(2026,9,i): 375. for i in range(1,9)}
        self.assertEqual(eligibility_balance(28000,28000,diverse,True,False,now,now,micro=True),3000)
        self.assertTrue(last_weekday(date(2026,10,30)))

    def test_target_can_fill_after_partial_only_at_the_weighted_price(self):
        when = date(2026,9,2)
        order = Offer('T','EURUSD',when,500,1,1.099)
        bars = {500:Bar(500,(1.1,1.11,1.0995,1.106),(1.10002,1.11002,1.09952,1.10602))}
        full, partial = [trade_path(order,bars,mode,1) for mode in ('FIXED','PARTIAL')]
        self.assertEqual(partial.exit_reason,'TARGET')
        self.assertEqual(len(partial.marks),1)
        self.assertGreater(partial.net_lot,full.net_lot)
        self.assertLess(partial.net_lot,3*partial.risk_lot)

    def test_causal_synthetic_winners_complete_both_phases_and_wait_for_first_payout(self):
        start = date(2026,4,1)
        end = date(2026,6,1)
        paths = defaultdict(list)
        for offset in range((end-start).days):
            day = start+timedelta(days=offset)
            if day.weekday() < 5:
                order = Offer('T','EURUSD',day,500,1,1.099)
                paths[day] = [PathResult(order,100,100000,
                                        ((505,300,-50,0),),300,'CONTROLLED_WIN',0)]
        result = run(paths,('T',),'FIXED',start,end,'CHALLENGE',(.008,.005,.004))
        self.assertEqual([p['stage'] for p in result['stages']],['CHALLENGE','VERIFICATION'])
        self.assertTrue(all(p['entry_days']>=4 for p in result['stages']))
        first_funded = next(t['day'] for t in result['trades'] if t['stage']=='FUNDED')
        request = result['payouts'][0]['request']
        self.assertGreaterEqual((date.fromisoformat(request)-date.fromisoformat(first_funded)).days,14)
        self.assertGreater(result['first_modeled_cash_days'],result['first_earned_payout_days'])
        self.assertGreater(result['ending_balance'],CAPITAL)
