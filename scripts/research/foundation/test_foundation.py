from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from campaign import DEFAULT_PLAN, fingerprint, screen, screen_prepared
from data import ROOT, claim_usage, development_only, materialize, read_json
from universe import DAY, rank
from dated_universe import START, daily_volume


class Inputs(unittest.TestCase):
    def test_sealed_data_rejected_before_io(self):
        with TemporaryDirectory() as dest:
            for a, b in [("2026-11-26","2026-11-28"), ("2026-12-02","2026-12-04")]:
                with self.assertRaisesRegex(ValueError, "HOLDOUT_EMBARGO"):
                    materialize(dict(start=a+"T00:00:00Z", end_exclusive=b+"T00:00:00Z"), Path(dest), True)
            self.assertEqual(list(Path(dest).iterdir()), [])
        development_only("2026-11-01T00:00:00Z", "2026-11-27T00:00:00Z")

    def test_reservations_prevent_overlapping_cross_mission_access(self):
        with TemporaryDirectory() as dest:
            root = Path(dest)
            dates = ("2030-01-01T00:00:00Z","2030-02-01T00:00:00Z")
            claim_usage(root, "crypto", *dates, "reserve", "F")
            with self.assertRaisesRegex(ValueError, "overlaps"):
                claim_usage(root, "crypto", *dates, "development", "A")
            claim_usage(root, "fx", *dates, "development", "C")
            with self.assertRaisesRegex(ValueError, "overlaps"):
                claim_usage(root, "all", *dates, "reserve", "F")
            with self.assertRaisesRegex(ValueError, "Existing source"):
                claim_usage(root, "crypto", "2025-05-01T00:00:00Z", "2025-06-01T00:00:00Z", "reserve", "F")

    def test_shared_cache_rejects_changed_archive_and_does_not_publish_it(self):
        from io import BytesIO
        with TemporaryDirectory() as dest, patch("data.urlopen", return_value=BytesIO(b"changed")):
            record = dict(start="2025-03-01T00:00:00Z", end_exclusive="2025-04-01T00:00:00Z",
                          sha256="a"*64, path=None, urls=["https://example.invalid/archive"], hash_unit="archive")
            with self.assertRaisesRegex(ValueError, "differs"):
                materialize(record, Path(dest), True)
            self.assertFalse(any((Path(dest)/"objects").iterdir()))

    def test_dated_turnover_requires_every_closed_hour(self):
        hour = 3_600_000
        rows = [[t, 0, 0, 0, 0, 0, t + hour - 1, 10] for t in range(START, START + DAY, hour)]
        self.assertEqual(daily_volume(rows, hour), 240)
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            daily_volume(rows[1:], hour)
        rows[0][6] += 1
        with self.assertRaisesRegex(ValueError, "close time"):
            daily_volume(rows, hour)

    def test_asof_dates_delistings_and_missing_volume(self):
        at = 2 * DAY
        states = [dict(symbol=s, known_at=0, effective_at=0, status="listed") for s in ["A","B","C"]]
        states += [dict(symbol="C", known_at=DAY, effective_at=DAY, status="delisted"),
                   dict(symbol="A", known_at=at+1, effective_at=at, status="delisted")]
        rows = [dict(symbol=s, open=DAY, end=at, known_at=at, quote_volume_usdt=v)
                for s, v in [("A",10),("B",20),("C",100)]]
        future = dict(rows[0], open=at, end=3*DAY, quote_volume_usdt=1000, known_at=3*DAY)
        self.assertEqual(rank(at, states, rows+[future], 2)["selected"], ["B","A"])
        self.assertEqual(rank(at, states, rows[:1], 2)["missing"], ["B"])
        self.assertFalse(rank(at, states, rows[:1], 2)["selected"])
        with self.assertRaisesRegex(ValueError, "Invalid prior-day"):
            rank(at, states, rows+rows[:1], 2)


class Research(unittest.TestCase):
    def test_resume_preserves_source_parity_and_losing_cells(self):
        plan = read_json(DEFAULT_PLAN)
        with TemporaryDirectory() as directory:
            store = Path(directory)
            first = screen(plan, store, 1)
            self.assertEqual((first["executed"], len(first["pending"])), (1,3))
            second = screen(plan, store)
            self.assertEqual((second["executed"], second["reused"], second["pending"]), (3,2,[]))
            result = read_json(store/"runs"/(first["results"][0]["trial"]+".json"))["result"]
            self.assertEqual((result["completed"],result["wins"]), (109,24))
            self.assertAlmostEqual(result["net_r"], 25.80244167)
            self.assertGreater(result["mean_hold_minutes"], 0)
            self.assertEqual(result["completed"]+result["open"]+result["unfilled"],result["proposals"])
            self.assertEqual(screen(plan, store)["executed"], 0)
            self.assertEqual(len(list((store/"runs").glob("*.json"))),4)
            self.assertTrue(any(x["stage4"]=="diagnose or retire" for x in second["results"]))

    def test_independent_workers_claim_once(self):
        plan = read_json(DEFAULT_PLAN)
        plan["candidates"] = plan["candidates"][:1]
        with TemporaryDirectory() as directory:
            with ThreadPoolExecutor(max_workers=2) as pool:
                runs = list(pool.map(lambda _: screen(plan, Path(directory)), range(2)))
            self.assertEqual(sorted(r["executed"] for r in runs), [0,1])
            self.assertEqual(runs[0]["results"], runs[1]["results"])

    def test_another_mission_can_use_a_python_worker_and_resume_its_receipt(self):
        worker = ("import json,sys\nfor line in sys.stdin:\n"
                  " x=json.loads(line)['candidate']['r']\n"
                  " print(json.dumps(dict(completed=1, net_r=x, expectancy_r=x, profit_factor=None)),flush=True)")
        plan = dict(adapter="fixture", mechanisms=["unit control"], development_utc=["2025-04-01T00:00:00Z",
                    "2025-04-02T00:00:00Z"], candidates=[dict(r=-0.5)],
                    screen_gates=dict(min_completed=1, expectancy_above_r=0, min_pf=1))
        context = dict(adapter="fixture", market="fx", stage=3, code={"fixture":fingerprint(worker)},
                       data={"fixture":fingerprint(plan["candidates"])}, runtimes={"python":"fixture"},
                       development_utc=plan["development_utc"])
        with TemporaryDirectory() as directory:
            args = (plan, Path(directory), context, {}, ["python", "-c", worker])
            first = screen_prepared(*args)
            self.assertEqual(first["results"][0]["net_r"], -0.5)
            self.assertEqual(screen_prepared(*args)["reused"], 1)

    def test_clean_preparation_reproduces_saved_qualification_input(self):
        from data import RESEARCH, checksum
        subprocess.run(["python3", "scripts/research/mission1/prepare_qualification_b.py"], cwd=ROOT,
                       stdout=subprocess.DEVNULL, check=True)
        source = read_json(RESEARCH / "mission1-qualification-b-20261202/signals.json.gz")
        self.assertEqual(checksum(ROOT/".tmp/qualification-b-input.json"), source["input_sha256"])


if __name__ == "__main__":
    unittest.main()
