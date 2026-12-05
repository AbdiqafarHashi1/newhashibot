import unittest

from crypto_prop_idea import A, H, Q, asia, offer, risk_budget_pct, rsi


class PropIdeaTests(unittest.TestCase):
    def test_requested_house_money_boundaries(self):
        self.assertEqual(risk_budget_pct(24999,'PHASE_1'),.5)
        self.assertEqual(risk_budget_pct(25000,'PHASE_1'),1)
        self.assertEqual(risk_budget_pct(25499,'PHASE_2'),1)
        self.assertEqual(risk_budget_pct(25500,'PHASE_2'),1.5)
        self.assertEqual(risk_budget_pct(30000,'FUNDED'),1)

    def test_asian_exit_and_geometry(self):
        s=offer('BTCUSDT',A,7*H+Q,1,100,98,106)
        self.assertEqual(s['maximum_hold_ms'],14*H-Q)
        self.assertEqual(s['partial_fraction'],0)
        self.assertIsNone(offer('BTCUSDT',A,7*H+Q,-1,100,98,94))

    def test_flat_strength_and_missing_asian_bar(self):
        prices=[dict(t=i*Q,o=100,h=101,l=99,c=100,v=10) for i in range(29)]
        self.assertEqual(rsi(prices)[-1],50)
        self.assertEqual(list(asia('BTCUSDT',prices[:5]+prices[6:])),[])


if __name__=='__main__':
    unittest.main()
