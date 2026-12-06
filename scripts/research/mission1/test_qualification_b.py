import json,unittest
from pathlib import Path
from qualification_b_screen import reject_holdout

class QualificationTests(unittest.TestCase):
 def test_both_holdouts_are_embargoed(self):
  from datetime import datetime
  protocol=json.loads((Path(__file__).resolve().parents[3]/'docs/research/mission1-20261202/qualification-b-protocol.json').read_text())
  ms=lambda x:int(datetime.fromisoformat(x.replace('Z','+00:00')).timestamp()*1000)
  reject_holdout(ms('2025-05-01T00:00:00Z'),ms('2025-08-01T00:00:00Z'),protocol)
  for start,end in [('2026-12-03T00:00:00Z','2026-12-04T00:00:00Z'),('2026-11-27T00:00:00Z','2026-11-28T00:00:00Z')]:
   with self.assertRaisesRegex(ValueError,'HOLDOUT_EMBARGO'):reject_holdout(ms(start),ms(end),protocol)

if __name__=='__main__':unittest.main()
