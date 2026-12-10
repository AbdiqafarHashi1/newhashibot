import unittest

from deadline_select import DAY, HOUR, estimates, samples_by_offer


class DeadlineRankTests(unittest.TestCase):
    at = 200*DAY
    candidate = dict(engine="A",symbol="BTC",side=1)
    record = dict(at=at,trend=1,expansion=False,candidates=[candidate,dict(engine="B",symbol="ETH",side=-1)])

    def label(self, created, published, cash=100.):
        return dict(created=created, published=published, closed=published-HOUR, engine="A", symbol="BTC",
                    alignment=1, expansion=False, risk=100., net=cash)

    def test_completed_and_recent_only(self):
        labels = [self.label(self.at-91*DAY,self.at), self.label(self.at-DAY,self.at+HOUR),
                  self.label(self.at-90*DAY,self.at), {**self.label(self.at-DAY,self.at),"published":None}]
        _,samples = samples_by_offer([self.record],labels)[self.at]
        self.assertEqual(len(samples["A"]),1)
        self.assertEqual(len(samples["B"]),0)
        self.assertEqual(samples["A"][0].tolist(),[90*DAY-HOUR,1.])

    def test_target_and_deadline_include_exact_boundary(self):
        labels = [self.label(self.at-2*DAY,self.at,200.)]
        _,samples = samples_by_offer([self.record],labels)[self.at]
        horizon = 2*DAY-HOUR
        hit,progress = estimates(self.candidate,self.record,samples,2.,horizon)
        self.assertGreater(hit,0.)
        self.assertAlmostEqual(progress,2*hit)
        self.assertEqual(estimates(self.candidate,self.record,samples,2.,horizon-1),(0.,0.))
        self.assertEqual(estimates(self.candidate,self.record,samples,2.01,horizon)[0],0.)

    def test_account_gap_caps_progress_and_loss_is_floored(self):
        _,samples = samples_by_offer([self.record],[self.label(self.at-DAY,self.at,800.)])[self.at]
        hit,progress = estimates(self.candidate,self.record,samples,1.25,DAY)
        self.assertAlmostEqual(progress,1.25*hit)
        _,negative = samples_by_offer([self.record],[self.label(self.at-DAY,self.at,-800.)])[self.at]
        self.assertAlmostEqual(estimates(self.candidate,self.record,negative,1.25,DAY)[1],-3*hit)


if __name__ == "__main__":
    unittest.main()
