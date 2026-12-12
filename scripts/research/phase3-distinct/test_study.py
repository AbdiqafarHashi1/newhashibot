"""Economic-model invariants: causality, executable sides, missing paths and frozen count."""
import tempfile
import unittest
import math
from pathlib import Path
import numpy as np
import pandas as pd

from execution import QuoteTape, replay, metrics
from market import MINUTE, STEP, noise_features, relative_features, restore
from study import configurations, fingerprint
from accounts import personal_book, admitted_signal_book, portfolio_candidates, CONTROL


def quote_frame(count=20, start="2025-02-03T10:00:00Z", price=1.1):
    index = pd.date_range(start, periods=count, freq="5min")
    return pd.DataFrame({"open":price,"high":price+.0002,"low":price-.0002,"close":price,
                         "ask_open":price+.00002,"ask_high":price+.00022,
                         "ask_low":price-.00018,"ask_close":price+.00002}, index=index)


def event(frame, side=1):
    at = int(frame.index[0].timestamp()*1000)
    return {"configuration":"test","symbol":"EURUSD","at":at,"side":side,
            "reference":1.1,"stop":1.1-side*.01,"target":1.1+side*.02,"deadline":at+30*MINUTE}


def session_frame(days=20):
    rows, index = [], []
    for j, day in enumerate(pd.bdate_range("2025-01-02", periods=days)):
        for k in range(17):
            at = day.tz_localize("Europe/London") + pd.Timedelta(hours=8,minutes=30*(k+1))
            op = 100 + j*.05 + k*.01
            rows.append({"open":op,"close":op+.02*(j%3+1),"atr":.5})
            index.append(at.tz_convert("UTC"))
    return pd.DataFrame(rows,index=pd.DatetimeIndex(index))


class CausalFeatures(unittest.TestCase):
    def test_exact_configuration_count_and_id_uniqueness(self):
        c = configurations()
        self.assertEqual(len(c),504)
        self.assertEqual(len({x["id"] for x in c}),504)
        self.assertEqual(sum(x["family"]=="SESSION_NOISE" for x in c),432)
        self.assertEqual(fingerprint(c),fingerprint(configurations()))

    def test_session_features_need_fourteen_prior_complete_sessions(self):
        frame = session_frame(15)
        features,_ = noise_features(frame,"LONDON")
        self.assertEqual(len(features),17)
        self.assertTrue(all(x["historical_sessions"]==14 for x in features))
        first = features[0]
        prior = [abs(frame.iloc[d*17].close/frame.iloc[d*17].open-1) for d in range(14)]
        self.assertAlmostEqual(first["sigma"],np.mean(prior))

    def test_appending_future_sessions_cannot_change_previous_features(self):
        short,long = session_frame(16),session_frame(20)
        a,_ = noise_features(short,"LONDON")
        b,_ = noise_features(long,"LONDON")
        cutoff = int(short.index[-1].timestamp()*1000)
        self.assertEqual(a,[x for x in b if x["at"]<=cutoff])

    def test_current_session_future_gap_cannot_erase_earlier_signal_features(self):
        frame = session_frame(15)
        a,_ = noise_features(frame,"LONDON")
        b,_ = noise_features(frame.drop(frame.index[-1]),"LONDON")
        self.assertEqual(a[:-1],b)

    def test_relative_quote_orientation_and_future_invariance(self):
        times = pd.date_range("2025-02-03T00:00:00Z",periods=200,freq="h")
        frames={}
        for symbol,rate in (("AUDUSD",-.0001),("EURUSD",-.00015),("GBPUSD",-.0002),("USDCAD",.00025),("USDJPY",.0004)):
            changes=rate+np.sin(np.arange(200)*1.7)*.0001
            frames[symbol]=pd.DataFrame({"close":100*np.exp(np.cumsum(changes)),"atr":.2},index=times)
        class Fixture:
            def __init__(self,n):self.n=n
            def bars(self,s,m):return frames[s].iloc[:self.n]
        a,_=relative_features(Fixture(120),24)
        b,_=relative_features(Fixture(200),24)
        self.assertTrue(a)
        self.assertTrue(all(x["symbol"]=="USDJPY" and x["side"]==1 and x["strong"]=="USD" and x["weak"]=="JPY" for x in a))
        end=int(times[119].timestamp()*1000)
        self.assertEqual(a,[x for x in b if x["at"]<=end])

    def test_restoration_rejects_wrong_archive_before_extraction(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"bad.zip";p.write_bytes(b"not the artifact")
            with self.assertRaisesRegex(ValueError,"HASH_MISMATCH"):restore(p,Path(tmp)/"data")


class ExecutableSettlement(unittest.TestCase):
    def test_stop_first_when_both_barriers_touched(self):
        f=quote_frame();f.iloc[0,f.columns.get_loc("low")]=1.08;f.iloc[0,f.columns.get_loc("high")]=1.13
        t,reason=QuoteTape("EURUSD",f).settle(event(f))
        self.assertIsNone(reason);self.assertEqual(t["reason"],"STOP");self.assertAlmostEqual(t["netR"],-1)

    def test_short_stop_uses_ask_not_bid(self):
        f=quote_frame();f.iloc[0,f.columns.get_loc("ask_high")]=1.111
        t,_=QuoteTape("EURUSD",f).settle(event(f,-1))
        self.assertEqual(t["reason"],"STOP")

    def test_positive_gap_does_not_improve_target_fill(self):
        f=quote_frame();f.iloc[1]=[1.13,1.14,1.13,1.13,1.13002,1.14002,1.13002,1.13002]
        t,_=QuoteTape("EURUSD",f).settle(event(f))
        self.assertEqual(t["reason"],"TARGET");self.assertLess(t["exit"],1.12)

    def test_gap_stop_fills_worse_observed_open(self):
        f=quote_frame();f.iloc[1]=[1.08,1.081,1.079,1.08,1.08002,1.08102,1.07902,1.08002]
        t,_=QuoteTape("EURUSD",f).settle(event(f))
        self.assertLess(t["netR"],-1.9)

    def test_delayed_signal_cancels_after_prearrival_stop_touch(self):
        f=quote_frame();f.iloc[0,f.columns.get_loc("low")]=1.08
        t,reason=QuoteTape("EURUSD",f).settle(event(f),delay_minutes=5)
        self.assertIsNone(t);self.assertEqual(reason,"pre_arrival_barrier_touched")

    def test_missing_entered_path_is_unresolved_and_not_a_close(self):
        f=quote_frame();e=event(f);f=f.drop(f.index[2])
        t,_=QuoteTape("EURUSD",f).settle(e)
        self.assertEqual(t["status"],"UNRESOLVED");self.assertNotIn("netR",t)
        m=metrics([t],e["at"],e["deadline"])
        self.assertEqual(m["resolved"],0);self.assertEqual(m["unresolved"],1)
        self.assertEqual(m["conservative_netR"],-1);self.assertEqual(m["winRatePct"],0)

    def test_entry_admission_uses_declared_horizon_not_later_target_hit(self):
        f=quote_frame();e=event(f);f.iloc[0,f.columns.get_loc("high")]=1.13
        trades,why=replay([e],{"EURUSD":QuoteTape("EURUSD",f)},e["at"],e["at"]+5*MINUTE)
        self.assertEqual(trades,[]);self.assertEqual(why["declared_horizon_outside_block"],1)

    def test_adverse_costs_cannot_improve_same_target_close(self):
        f=quote_frame();f.iloc[1,f.columns.get_loc("high")]=1.13
        tape=QuoteTape("EURUSD",f);a,_=tape.settle(event(f));b,_=tape.settle(event(f),"adverse")
        self.assertLess(b["net_per_lot"],a["net_per_lot"])
        self.assertGreater(b["commission_per_lot"],a["commission_per_lot"])


class MatchedAccounts(unittest.TestCase):
    def test_commission_is_not_double_booked_in_cash_and_lot_floor_is_respected(self):
        f=quote_frame();f.iloc[1,f.columns.get_loc("high")]=1.13
        e=event(f);t,_=QuoteTape("EURUSD",f).settle(e);t["candidate_id"]="fill"
        r=personal_book([t],5000,1,1,e["at"]-60*MINUTE,e["deadline"])
        lots=math.floor((5000*.01/t["risk_per_lot"]+1e-12)*100)/100
        self.assertAlmostEqual(r["finalBalance"],5000+lots*t["net_per_lot"])
        self.assertEqual(r["closedTrades"],1)
        self.assertAlmostEqual(r["closed"][0]["lots"],lots)

    def test_small_capital_does_not_invent_fractional_minimum_lots(self):
        f=quote_frame();e=event(f);t,_=QuoteTape("EURUSD",f).settle(e);t["candidate_id"]="fill"
        r=personal_book([t],500,.5,1,e["at"],e["deadline"])
        self.assertEqual(r["entries"],0)
        self.assertEqual(r["finalBalance"],500)
        self.assertEqual(r["blocked"]["below_minimum_lot_by_risk"],1)

    def test_unknown_entry_path_stays_open_and_blocks_later_risk(self):
        f=quote_frame();e=event(f);f=f.drop(f.index[2]);t,_=QuoteTape("EURUSD",f).settle(e);t["candidate_id"]="unknown"
        later={**t,"candidate_id":"later","start":t["deadline"]}
        r=personal_book([t,later],25000,.5,2,e["at"],e["deadline"]+30*MINUTE)
        self.assertTrue(r["dataReconciliationRequired"])
        self.assertEqual(r["openPositions"],1)
        self.assertEqual(r["closedTrades"],0)
        self.assertEqual(r["blocked"]["unresolved_position"],1)

    def test_control_priority_and_correlated_fx_exclusion(self):
        f=quote_frame();e=event(f);t,_=QuoteTape("EURUSD",f).settle(e)
        control={**t,"candidate_id":"control","configuration":CONTROL,"symbol":"XAUUSD"}
        first={**t,"candidate_id":"first","configuration":"new-a"}
        second={**t,"candidate_id":"second","configuration":"new-b","symbol":"GBPUSD"}
        priced={CONTROL:[control],"new-a":[first],"new-b":[second]}
        candidates=portfolio_candidates({"strategies":["new-a","new-b",CONTROL]},priced,e["at"],e["deadline"])
        admitted,_=admitted_signal_book(candidates,1)
        self.assertEqual(admitted[0]["candidate_id"],"control")
        admitted,why=admitted_signal_book([first,second],2)
        self.assertEqual(len(admitted),1)
        self.assertEqual(why["overlapping_usd_fx_leg"],1)


if __name__=="__main__":unittest.main()
