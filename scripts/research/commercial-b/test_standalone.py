"""Causal clocks, listing prices, cost and funding guards for the independent screens."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import numpy as np
import pandas as pd

from benchmark_flow import examine, session_days
from chain_spot import proposals
from dated_basis import hurdle, published, simulate
from forced_flow import candidates as forced_candidates
from intraday_feasibility import directional, rotation, value_area
from new_issues import signals
from panel import DAY, FIVE, HOUR, stamp


class StandaloneRules(unittest.TestCase):
    def test_forced_orders_need_distinct_seconds_and_a_closed_confirmation(self):
        day="2025-07-01"
        start=stamp(day)
        now=start+2*HOUR
        rows=np.tile([100.,100.5,99.5,100.],(288,1))
        rows[24,3],rows[25,3]=101.,100.6
        clock=pd.DataFrame({"TEST":[True]},index=[now])
        tape=SimpleNamespace(start=start,native={"TEST":rows},observed=clock,turnover_rank=clock*1.,
                             hours={"quote_volume":clock*12_000_000.})
        with TemporaryDirectory() as temporary:
            store=Path(temporary)
            folder=store/"forced-orders"
            folder.mkdir()
            moments=now*1000+np.arange(3)*1_000_000
            frame=pd.DataFrame(dict(exchange="binance-futures",symbol="TEST",timestamp=moments,
                                    local_timestamp=moments,side="buy",price=100.,amount=400.))
            path=folder/f"{day}-TEST.csv.gz"
            frame.to_csv(path,index=False)
            _,signals=forced_candidates(store,dict(date=day,symbol="TEST"),tape)
            self.assertEqual([(s["side"],s["confirmed_at"]) for s in signals],[(1,now+2*FIVE)])
            frame["local_timestamp"]=now*1000+np.arange(3)*100
            frame["timestamp"]=frame.local_timestamp
            frame.to_csv(path,index=False)
            self.assertFalse(forced_candidates(store,dict(date=day,symbol="TEST"),tape)[1])

    def test_intrinsic_switches_use_only_completed_closes(self):
        prices=np.array([100.,99.,97.,98.,99.,100.,99.,97.])
        bars=np.repeat(prices[:, None],4,axis=1)
        signals=list(directional(0,bars,.02))
        self.assertEqual([(s[0],s[1]) for s in signals],[(3*FIVE,-1),(5*FIVE,1),(8*FIVE,-1)])
        self.assertEqual(list(directional(0,bars[:5],.02)),signals[:2])

    def test_rotation_requires_two_closed_periods_in_prior_value(self):
        prior=np.tile([100.,110.,90.,105.],(288,1))
        area=value_area(prior)
        self.assertTrue(90.<=area[0]<area[1]<=110.)
        bars=np.tile([99.5,101.,99.4,100.5],(12,1))
        self.assertEqual(list(rotation(0,bars[:11],(100.,105.))),[])
        signal=list(rotation(0,bars,(100.,105.)))[0]
        self.assertEqual((signal[0],signal[1],signal[4]),(12*FIVE,1,105.))

    def test_benchmark_clock_and_aggressive_sell_imbalance(self):
        dates=[d.isoformat() for d in session_days("2025-01-08","2025-01-11")]
        self.assertEqual(dates,["2025-01-08","2025-01-10"])
        bars=np.tile([100.,101.,97.,98.,200_000.,80_000.],(13,1))
        bars[-1]=[98.,98.7,97.9,98.2,200_000.,100_000.]
        status,setup=examine(bars)
        self.assertEqual(status,"setup")
        self.assertEqual(setup["target"],100.)
        self.assertAlmostEqual(setup["risk"],1.2)
        bars[:12,5]=115_000.
        self.assertEqual(examine(bars)[0],"no_sell_imbalance")
        self.assertEqual(examine(bars[:-1])[0],"missing_observation")

    def test_listing_vwap_uses_real_base_volume_and_closed_hour(self):
        units=27*12
        index=np.arange(units)*FIVE
        prices=np.full(units,99.)
        prices[:6*12]=100.
        df=pd.DataFrame(dict(open=prices,high=prices+.1,low=prices-.1,close=prices,
                             volume=np.full(units,2000.),quote_volume=prices*2000.),index=index)
        df.loc[24*HOUR:25*HOUR-FIVE,"high"]=101.
        found=signals("TESTUSDT",0,df,27*HOUR)
        e,vwap=found[0]
        self.assertEqual((e.family,e.side,e.at,vwap),("inventory_rejection",-1,25*HOUR,100.))
        future=df.copy()
        future.loc[25*HOUR:,"close"]=110.
        self.assertEqual(signals("TESTUSDT",0,future,27*HOUR)[0],found[0])
        gap=df.copy()
        gap.loc[0]=np.nan
        self.assertEqual(signals("TESTUSDT",0,gap,27*HOUR),[])

    def test_two_leg_cash_costs_and_entry_hurdle(self):
        clock=np.arange(70*DAY//FIVE)*FIVE
        spot=np.tile([100.,100.,100.,100.,200_000.],(len(clock),1))
        future=spot.copy()
        future[:,:4]+=5
        setup=published(clock,[spot,future],65*DAY)
        self.assertEqual(setup["at"],5*DAY)
        pos=int(setup["at"]//FIVE)
        future[pos+6:,:4]=100.5
        r=simulate(clock,[spot,future],setup,15,True)
        self.assertEqual(r["status"],"spread_target")
        self.assertAlmostEqual(r["total_fees"],.0015*(100+105+100+100.5))
        self.assertGreater(r["financing"],0)
        self.assertAlmostEqual(r["capital_return"],r["net_dollars"]/205)
        future[pos+3,2]=101.
        self.assertLess(.01,hurdle(60))
        self.assertEqual(simulate(clock,[spot,future],setup,15,True)["status"],"spread_unavailable_at_arrival")

    def test_fee_shock_requires_two_full_additional_days(self):
        dates=np.arange(70)*DAY
        fees=pd.Series(10.,index=dates)
        close=pd.Series(100.,index=dates)
        fees.at[50*DAY]=30.
        close.at[50*DAY]=96.
        close.at[51*DAY]=98.
        daily=pd.DataFrame({"close":close})
        offers=list(proposals("ETH",daily,pd.Series(2.,index=dates),fees,45*DAY,60*DAY))
        self.assertEqual([(o["source_day"],e.at) for o,e in offers],[(50*DAY,54*DAY)])
        self.assertEqual(offers[0][1].entry,100.)
