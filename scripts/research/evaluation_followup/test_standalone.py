import unittest
from datetime import date
from types import SimpleNamespace

import numpy as np
import pandas as pd

from carry import paired_trade
from dated_contracts import DAY, HOUR, Q
from event_clocks import column_breaks
from fixing import signals as fixing_signals
from listing_data import witnesses
from listing_study import execute as launch_trade, propose
from slow_and_rates import daily_state
from standalone import execute, spring_tests, value_area
from standalone_account import CAPITAL, LAUNCH, TREND, Offer, purchase, trace
from volume_clock import buckets
from yield_vintages import parse


def bar(o=100., h=101., l=99., c=100., v=1e5):
    return dict(o=o,h=h,l=l,c=c,v=v,quote=v*c)


class StandaloneTests(unittest.TestCase):
    def test_spring_needs_a_later_test_and_confirmation(self):
        step=4*HOUR
        data=[bar(h=106.,l=98.) for _ in range(18)]
        data.extend((bar(h=102.,l=97.5,c=99.),bar(h=99.5,l=97.75,c=98.25,v=500),bar(h=102.,l=98.,c=100.5)))
        f=pd.DataFrame(data,index=np.arange(len(data))*step)
        self.assertEqual(spring_tests(f.iloc[:-1]),[])
        found=spring_tests(f)
        self.assertEqual([(e["spring"],e["test"],e["at"],e["side"]) for e in found],[(19*step,20*step,21*step,1)])

    def test_value_area_occupancy_ignores_order(self):
        highs=np.array([101.,100.02,100.03,100.05]*12)
        lows=np.array([99.,100.01,99.97,100.02]*12)
        a=value_area(highs,lows)
        self.assertEqual(a,value_area(highs[::-1],lows[::-1]))
        self.assertTrue(a[0]<=a[1]<=a[2])
        self.assertLess(abs(a[1]-100),.2)

    def test_price_columns_only_use_closed_prices(self):
        boxes=np.array([100,103,98,103,98,104,99,95,110,108])
        t=np.arange(len(boxes))*Q
        prefix=column_breaks(t[:6],boxes[:6])
        self.assertTrue(any(x["triple"] and x["side"]==1 for x in prefix))
        self.assertEqual(prefix,[x for x in column_breaks(t,boxes) if x["at"]<=6*Q])

    def test_intraday_high_does_not_revise_prior_daily_channel(self):
        h={t:bar() for t in range(60*DAY//HOUR)}
        h={t*HOUR:b for t,b in h.items()}
        tape=SimpleNamespace(trade={"S":h})
        original=daily_state(tape,"S").loc[58*DAY].to_dict()
        h[58*DAY+HOUR]["h"]=1e5
        self.assertEqual(original,daily_state(tape,"S").loc[58*DAY].to_dict())

    def test_volume_bucket_threshold_is_fixed_from_completed_days(self):
        clock=np.arange(22*1440)*60
        minute=pd.DataFrame({"dollars":10.,"buy":6.,"l":99.,"h":101.},index=clock)
        minute.loc[minute.index>=21*DAY,"dollars"]=20.
        f=buckets(minute)
        self.assertEqual(f.target.unique().tolist(),[300.])
        self.assertEqual(f.known.iloc[0],20*DAY+30*60)

    def test_asof_series_rejects_later_vintage_and_post_cutoff_data(self):
        start,end=date(2025,1,1),date(2025,1,3)
        valid=b"observation_date,DFII10_20250106\n2025-01-03,2.23\n"
        self.assertEqual(parse(valid,"DFII10",date(2025,1,6),start,end),{"2025-01-03":2.23})
        with self.assertRaises(ValueError):
            parse(valid,"DFII10",date(2025,1,7),start,end)
        with self.assertRaises(ValueError):
            parse(valid.replace(b"01-03",b"01-07"),"DFII10",date(2025,1,6),start,end)

    def test_stop_before_target_with_fees_and_funding(self):
        rows={0:bar(),Q:bar(h=110,l=90),2*Q:bar()}
        tape=SimpleNamespace(funding={"S":{Q:(1,.001)}},mark={"S":rows})
        t=execute(dict(at=0,end=2*Q,side=1,stop=95.,target=105.),"S",rows,tape,False)
        self.assertEqual(t["reason"],"stop")
        self.assertLess(t["funding"],0)
        self.assertAlmostEqual(t["net"]*250,t["cash"])
        self.assertAlmostEqual(t["cash"],t["gross"]-t["fees"]-t["slippage"]+t["funding"])

    def test_calendar_hedge_observes_dated_fill_before_hedging_and_closes_orphan(self):
        spot={t:bar() for t in range(0,4*HOUR,Q)}
        spot[Q]=bar(v=0.)
        dated={t:bar(v=50.) for t in spot}
        tape=SimpleNamespace(funding={"BTCUSDT":{}},mark={"BTCUSDT":spot})
        e=dict(at=0,expiry=4*HOUR,side=1,reference=100.,contract="future")
        tr=paired_trade(e,"BTCUSDT",spot,dated,{"perp":spot,"dated":dated},tape,4*HOUR,False)
        self.assertTrue(tr["closed"])
        self.assertEqual([(x["leg"],x["reason"],x["bar"]) for x in tr["fills"]],
                         [("dated","dated-entry",0),("dated","orphan-unwind",2*Q)])
        self.assertLess(tr["cash"],0)
        self.assertFalse(any(tr["residual"].values()))

    def test_launch_witness_and_day_three_decision_are_asof(self):
        cash=[dict(venue="test",pair="X-USD",since=-10*DAY,until=4*DAY)]
        self.assertTrue(witnesses(cash,DAY,before=-7*DAY))
        self.assertFalse(witnesses(cash,4*DAY))
        rows={t:bar(c=100. if t<2*DAY else 90.,v=3000.) for t in range(0,3*DAY,Q)}
        e=propose("fading-demand",0,12*DAY,cash,rows)
        self.assertEqual((e["at"],e["side"]),(3*DAY,-1))
        rows[3*DAY]=bar(c=500.,v=1e12)
        self.assertEqual(e,propose("fading-demand",0,12*DAY,cash,rows))
        del rows[Q]
        self.assertEqual(propose("fading-demand",0,12*DAY,cash,rows),"incomplete-observation")

    def test_launch_execution_caps_participation_and_resolves_partial_exit(self):
        e=dict(at=0,end=2*Q,side=-1,stop=105.,last=100.,prior_volume=250.)
        rows={t:bar(v=40. if t==2*Q else 250.) for t in range(0,5*Q,Q)}
        tr=launch_trade(e,"S",rows,{}, {},6*Q,False)
        self.assertEqual(tr["quantity"],1.25)
        self.assertEqual(len(tr["exits"]),2)
        self.assertAlmostEqual(sum(f["quantity"] for f in tr["exits"]),tr["quantity"])
        self.assertTrue(all(f["quantity"]<=.005*f["volume"] for f in tr["exits"]))
        self.assertAlmostEqual(tr["cash"],tr["gross"]-tr["fees"]-tr["slippage"]+tr["funding"])
        del rows[Q]
        u=launch_trade(e,"S",rows,{}, {},6*Q,False)
        self.assertEqual((u["unresolved"],u["residual"]),("unobservable-open-position",1.25))

    def test_fixing_waits_for_fifteen_previous_sessions(self):
        times=[i*DAY+16*HOUR for i in range(16)]
        data={t+offset:bar() for t in times for offset in range(-HOUR,0,Q)}
        for k in range(-HOUR,0,Q):
            data[times[-1]+k]=bar(h=103,l=99,c=103.,v=3e5)
        n,events=fixing_signals(data,times,0,20*DAY)
        self.assertEqual((n,len(events),events[0]["at"],events[0]["side"]),(1,1,times[-1],-1))

    def test_shared_phase_wait_and_liquidation_capacity(self):
        # Four quarters after passing Phase 1, Phase 2 may open a new position.
        def opportunity(t,cash,allow=True):
            curve=np.array([[cash,cash,cash,cash,0.,allow]])
            return Offer(LAUNCH,"S",t,t,curve,str(t))
        offers={0:[opportunity(0,2050)],Q:[opportunity(Q,2000)],5*Q:[opportunity(5*Q,1300)]}
        a=purchase(offers,sorted(offers),0,8*Q,(LAUNCH,))
        self.assertEqual([p["at"] for p in a["phases"]],[Q,6*Q])
        self.assertEqual(len(a["entries"]),2)
        self.assertEqual(a["skipped"]["busy-or-review"],1)
        path=np.array([[0.,0.,2050.,2050.,1.,False],[2100.,0.,2100.,2100.,0.,True]])
        one=Offer(LAUNCH,"S",0,0,path,"signal")
        a=purchase({0:[one]},[0],0,4*Q,(LAUNCH,))
        self.assertEqual([p["at"] for p in a["phases"]],[2*Q])

    def test_future_hour_extreme_cannot_trigger_an_earlier_account_failure(self):
        b=bar(h=101,l=99)
        hour=bar(h=1000,l=1.)
        trade=dict(side=1,quantity=1.,entry=100.,opened=0,ended=Q,reason="stop",exit=99.,
                   cash=-1.-.0006*(100.+99.))
        curve=trace(trade,TREND,"base",{0:b},{0:hour},{})
        self.assertGreater(curve[0,1],-2)

    def test_drawdown_applies_before_phase_credit(self):
        curve=np.array([[0.,-1300.,2400.,2400.,1.,True]])
        offer=Offer(TREND,"S",0,0,curve,"t")
        a=purchase({0:[offer]},[0],0,2*Q,(TREND,))
        self.assertEqual(a["failure"]["reason"],"daily")
        self.assertEqual(a["phases"],[])


if __name__=="__main__":
    unittest.main()
