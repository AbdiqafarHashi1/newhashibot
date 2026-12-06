import unittest
from datetime import datetime, timedelta
from instant import replay

OPEN = "2026-03-28T12:00+00:00"

def event(at, kind, equity, amount=0):
    return dict(at=datetime.fromisoformat(at), kind=kind, amount=amount, equity=equity)

def run(rows, now=None):
    events = [event(OPEN,"open",10000), *rows]
    numbered = [dict(seq=i, **row) for i,row in enumerate(events,1)]
    return replay(10000,numbered,as_of=now or events[-1]["at"],max_age=timedelta(seconds=1))

class Instant(unittest.TestCase):
    def test_daily_exact_then_below_and_recover(self):
        edge = event(OPEN,"mark",9700)
        self.assertEqual(run([edge])["status"],"observed")
        r = run([edge,event(OPEN,"mark",9699),event(OPEN,"mark",11000)])
        self.assertEqual((r["status"],r["first_breach"]["seq"]),("breached",3))

    def test_intraday_realized_peak_and_withdrawal(self):
        rows = [event(OPEN,"mark",16000),event(OPEN,"close",11200,1200)]
        self.assertEqual(run(rows)["total_floor"],10200)
        rows.append(event(OPEN,"withdrawal",10200,-1000))
        self.assertEqual(run(rows)["status"],"observed")
        rows.append(event(OPEN,"withdrawal",10199,-1))
        self.assertTrue(run(rows)["first_breach"]["total"])

    def test_midnight_and_dst(self):
        rows = [event(OPEN,"close",10100,100),
                event("2026-03-28T23:00+00:00","midnight",9850),
                event("2026-03-29T22:00+00:00","midnight",9800)]
        r = run(rows)
        self.assertEqual((r["daily_floor"],r["status"]),(9800,"observed"))

    def test_net_consistency_and_reward_reset(self):
        rows = []
        capital = 10000
        for date,profit in [(28,30),(29,30),(30,30),(31,20)]:
            if date > 28:
                stamp = f"2026-03-{date}T00:00:00" + ("+01:00" if date == 29 else "+02:00")
                rows.append(event(stamp,"midnight",capital))
            capital += profit
            stamp = f"2026-03-{date}T13:00+00:00"
            rows.append(event(stamp,"close",capital,profit))
        rows.append(event("2026-04-01T00:00+02:00","midnight",capital))
        stamp = "2026-04-01T08:00+02:00"
        rows.extend([event(stamp,"close",10100,-10),event(stamp,"objectives_met",10100)])
        self.assertTrue(run(rows)["last_consistency"]["meets"])
        rows.extend([event(stamp,"close",10099,-1),event(stamp,"objectives_met",10099)])
        r = run(rows)
        self.assertEqual((r["last_consistency"]["meets"],r["status"]),(False,"observed"))
        rows.extend([event(stamp,"withdrawal",10049,-50),event(stamp,"objectives_met",10049)])
        self.assertEqual(run(rows)["last_consistency"]["net"],0)
        self.assertEqual(run(rows)["peak"],10110)

    def test_evidence_quality(self):
        start = datetime.fromisoformat(OPEN)
        for rows,now in [([],start+timedelta(seconds=2)),
                         ([event("2026-03-29T08:00+00:00","mark",10000)],None),
                         ([event("2026-03-28T11:59+00:00","mark",10000)],start)]:
            self.assertEqual(run(rows,now)["status"],"unknown")
        opening = dict(seq=1,**event(OPEN,"open",10000))
        for bad in [dict(seq=3,**event(OPEN,"mark",10000)),dict(seq=2),opening]:
            self.assertEqual(replay(10000,[opening,bad],as_of=start,max_age=timedelta(0))["status"],"unknown")
        self.assertEqual(run([event(OPEN,"mark",9500)],start+timedelta(hours=2))["status"],"breached")
