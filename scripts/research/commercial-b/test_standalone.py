"""Causal clocks, listing prices, cost and funding guards for the independent screens."""
import unittest

import numpy as np
import pandas as pd

from benchmark_flow import examine, session_days
from chain_spot import proposals
from dated_basis import hurdle, published, simulate
from new_issues import signals
from panel import DAY, FIVE, HOUR


class StandaloneRules(unittest.TestCase):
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
