from copy import deepcopy
from unittest import TestCase

from crypto_prop_ceiling_sweep import TRAINING_END, eligible, row_stats, training_nomination
from crypto_prop_2step_data import epoch


class CeilingSelectionTest(TestCase):
    def test_training_selection_ignores_passes_failures_and_payouts_after_cutoff(self):
        early = dict(start=epoch('2025-11-01'),phase1_at=TRAINING_END-200,full_at=TRAINING_END-100,
                     paid_at=TRAINING_END+10,failure='STATIC_LOSS',failure_at=TRAINING_END+20)
        late = dict(start=epoch('2025-12-01'),phase1_at=TRAINING_END-50,full_at=TRAINING_END+10,
                    paid_at=TRAINING_END+20,failure=None,failure_at=None)
        stats = row_stats([early,late])
        self.assertEqual(stats['2025']['full'],2)
        self.assertEqual(stats['training']['full'],1)
        self.assertEqual(stats['training']['paid'],0)
        self.assertEqual(stats['training']['firm_breaches'],0)
        self.assertEqual(training_nomination([dict(id=1,**stats)])['id'],1)

    def test_promotion_requires_payout_conversion_and_both_cohorts_hold_floor(self):
        passed = dict(full=10,paid=9,firm_breaches=0)
        row = dict(overall=passed,**{'2025':{'full':5},'2026':{'full':5}})
        floor = {'2025':{'full':4},'2026':{'full':5}}
        self.assertTrue(eligible(row,floor))
        for field,value in (('full',9),('paid',8),('firm_breaches',1)):
            failed = deepcopy(row)
            failed['overall'][field] = value
            self.assertFalse(eligible(failed,floor))
        failed = deepcopy(row)
        failed['2026']['full'] = 4
        self.assertFalse(eligible(failed,floor))
