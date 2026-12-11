from datetime import date
import json
import sqlite3
import unittest

from shadow_report import report


class ReceiverReport(unittest.TestCase):
    def test_only_confirmed_private_receipts_count_and_missing_days_remain_visible(self):
        db=sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("create table progress(scope,version);create table receipts(scope,key,at,state,reason,message_id,provider_time,acknowledged_at);"
                         "create table shadow_batches(scope,version,decision_at,processed_at,events,reference_results);"
                         "insert into progress values('probe',1)")
        at=1749117600000
        db.execute("insert into shadow_batches values(?,?,?,?,?,?)",("probe",1,at,at+3000,
                   json.dumps([dict(signal_status="CONFIRMED",parent_conditional_id="a",symbol="BTCUSDT")]),
                   json.dumps([dict(setupId="a",closedAt=at,outcome="STOP")])))
        db.executemany("insert into receipts values(?,?,?,?,?,?,?,?)",[
            ("probe","a:CONFIRMED",at,"delivered",None,"10",at+2000,at+3000),
            ("probe","a:PRIMARY_RESULT",at,"delivered",None,"11",at+2000,at+3000),
            ("probe","b:CONFIRMED",at,"uncertain",None,None,None,None),
            ("probe","c:CONDITIONAL",at,"delivered",None,"12",at+1000,at+1000)])
        r=report(db,"probe",date(2025,6,5),date(2025,6,7))
        self.assertEqual(r["acknowledged_per_calendar_day"],.5)
        self.assertEqual(r["daily_acknowledged_by_signal_date"],{"2025-06-05":1,"2025-06-06":0})
        self.assertEqual(r["unverified_quarter_hours"],191)
        self.assertEqual(r["decision_to_provider_seconds"]["p95"],2)
        self.assertEqual(r["delivered_reference_levels"],{"STOP":1})
        self.assertIsNone(r["subscriber_net_win_rate"])
