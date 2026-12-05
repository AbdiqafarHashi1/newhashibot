import unittest
from screen import receipt

class Receipts(unittest.TestCase):
    def setUp(self):
        self.q = {"12:29":("a",99,101),"12:34":("b",100,102),
                  ("12:35","base"):("c",101,103),("13:05","base"):("d",105,107)}
    def test_long(self):
        self.assertAlmostEqual(receipt(self.q,"base",0)["usd_oz"],1.89)
    def test_short(self):
        self.q["12:34"] = ("b",96,98)
        self.assertAlmostEqual(receipt(self.q,"base",0)["usd_oz"],-6.11)
    def test_delay_requires_own_quote(self):
        self.assertIn("skip",receipt(self.q,"base",5))
    def test_flat(self):
        self.q["12:34"] = self.q["12:29"]
        self.assertEqual(receipt(self.q,"base",0)["skip"],"flat predictor")

class ArchiveWindow(unittest.TestCase):
    def test_boundaries_and_digest(self):
        import hashlib
        import tempfile
        import zipfile
        from pathlib import Path
        from screen import read_quotes
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"fixture.zip"
            stamps = ["12:29:57.999","12:29:58.000","12:34:59.999","12:35:00.199",
                      "12:35:00.200","12:35:00.500","13:05:02.201","13:05:02.501"]
            lines = ["Exness,Symbol,Timestamp,Bid,Ask"]
            for i, stamp in enumerate(stamps):
                lines.append(f"exness,XAUUSD_Raw_Spread,2026-09-04T{stamp}Z,{100+i},{101+i}")
            with zipfile.ZipFile(path,"w") as archive:
                archive.writestr("quotes.csv","\n".join(lines))
            with self.assertRaises(ValueError):
                read_quotes(path,"09","wrong")
            slots = read_quotes(path,"09",hashlib.sha256(path.read_bytes()).hexdigest())["2026-09-04"]
            self.assertEqual(slots["12:29"][1],101)
            self.assertEqual(slots["12:34"][1],102)
            self.assertEqual(slots["12:35","base"][1],104)
            self.assertEqual(slots["12:35","stress"][1],105)
            self.assertNotIn(("13:05","base"),slots)
            self.assertEqual(slots["13:05","stress"][1],106)
