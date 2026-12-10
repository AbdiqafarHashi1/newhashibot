import sys
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace

import numpy as np
import pandas as pd

from paths import ROOT
from adaptive import LAG, MEMORY, OnlineHistory, market_states, rule_priority
from dex_flow import signed
from evaluation_replay import HOUR
from native_select import statistics
from onchain import COLLATERAL, DEBT, POOL, TOPIC, forced_hours, normalized
from pairs import trade
from position_screen import align_snapshots
from retest import resting
from spot import classify, venue_scores
from walk_forward import prior_labels
from us_open import QUARTER, closeout, opportunity, sessions
sys.path.insert(0, str(ROOT/"scripts/execution"))
from crypto_prop_stop_budget import available_units, stop_cost


class ResearchTests(unittest.TestCase):
    def test_spot_group_is_keyed_to_original_impulse_and_needs_both_venues(self):
        at = 100*HOUR
        scores = pd.DataFrame([[1.1, 1.2], [-4, -4]], index=[at-3*HOUR, at-HOUR])
        self.assertEqual(classify(scores, at, -1), "confirmed")
        self.assertEqual(classify(scores, at, 1), "divergent")
        scores.iloc[0, 1] = 0
        self.assertEqual(classify(scores, at, -1), "mixed")
        scores.iloc[0, 1] = np.nan
        self.assertEqual(classify(scores, at, -1), "missing")

    def test_one_missing_spot_hour_invalidates_the_venue_lookback(self):
        clock = np.arange(60)*HOUR
        data = pd.DataFrame([(t, v, a, 100+i) for i, t in enumerate(clock)
                             for v in ("coinbase", "binance") for a in ("BTC", "ETH", "SOL")
                             if (i, v, a) != (19, "coinbase", "ETH")], columns=["at", "venue", "asset", "close"])
        scores = venue_scores(data, clock)
        self.assertTrue(np.isfinite(scores.binance.iloc[-1]))
        self.assertTrue(np.isnan(scores.coinbase.iloc[-1]))

    def test_position_snapshots_use_exact_ten_minute_lag(self):
        panel = SimpleNamespace(clock=np.array([0, HOUR]), symbols=["BTCUSDT"])
        rows = pd.DataFrame([[3000, "BTCUSDT", 100, 1, 1], [3600, "BTCUSDT", 999, 1, 1]],
                            columns=["snapshot", "symbol", "oi", "accounts", "top_positions"])
        values = align_snapshots(rows, panel)["oi"]
        self.assertAlmostEqual(values.iloc[0, 0], np.log(100))
        self.assertTrue(np.isnan(values.iloc[1, 0]))

    def test_monthly_fits_purge_delayed_full_horizon(self):
        at = 100*24*HOUR
        clock = at-np.array([85*24, 75, 74, 73, 72, 0])*HOUR
        self.assertEqual(prior_labels(clock, at, 72).tolist(), [False, True, True, False, False, False])

    def test_canceled_hedge_has_no_fill_or_funding(self):
        symbols = ("SOLUSDT", "BTCUSDT")
        bars = {s: {h*HOUR: dict(o=100., h=101., l=99., c=100.) for h in range(6)} for s in symbols}
        bars["SOLUSDT"][HOUR]["l"] = 80.
        tape = SimpleNamespace(trade=bars, mark=bars, funding={s: {} for s in symbols})
        event = dict(at=0, symbol="SOLUSDT", side=1, beta=1., width=5., hedge_width=5.)
        result = trade(tape, event, 3, True, True)
        self.assertEqual([(f[1], f[2]) for f in result["fills"]], [("SOLUSDT", "enter"), ("SOLUSDT", "intrabar-stop")])
        self.assertEqual(result["ended"], 2*HOUR)
        self.assertEqual(result["funding"], 0.)

    def test_surviving_hedge_unwinds_at_next_open_with_both_leg_costs(self):
        bars = {s: {h*HOUR: dict(o=100., h=101., l=99., c=100.) for h in range(6)} for s in ("SOLUSDT", "BTCUSDT")}
        bars["SOLUSDT"][HOUR]["l"] = 80.
        tape = SimpleNamespace(trade=bars, mark=bars, funding={"SOLUSDT": {}, "BTCUSDT": {HOUR: (8, .001)}})
        r = trade(tape, dict(at=0, symbol="SOLUSDT", side=1, beta=1., width=5., hedge_width=5.), 3, False, True)
        self.assertEqual([f[:3] for f in r["fills"]][-2:], [[2*HOUR, "SOLUSDT", "intrabar-stop"], [2*HOUR, "BTCUSDT", "stop"]])
        self.assertGreater(r["funding"], 0.)
        self.assertAlmostEqual(r["gross"]-r["fees"]-r["slippage"]+r["funding"], r["net"])

    def test_budget_reserves_existing_positions_and_never_offsets_them(self):
        args = (25000, 25000, 25000)
        free = available_units(*args, [], 1, 100., 98., 1.)
        less = available_units(*args, [(-1, 20., 100., 102.)], 1, 100., 98., 1.)
        self.assertTrue(0 < less < free)
        self.assertAlmostEqual(free/2, available_units(*args, [], 1, 100., 98., .5))
        self.assertGreater(stop_cost(1, 95, 98), 0.)
        self.assertGreater(stop_cost(-1, 104, 102), 0.)
        self.assertEqual(available_units(23000, 25000, 24500, [], 1, 100., 98., 1.), 0.)

    def test_cash_session_calendar_observes_dst_mourning_and_early_closes(self):
        utc_opens = [datetime.fromtimestamp(t, timezone.utc).strftime("%m-%d %H:%M")
                     for t in sessions("2025-03-07", "2025-03-11")]
        self.assertEqual(utc_opens, ["03-07 14:30", "03-10 13:30"])
        self.assertEqual(list(sessions("2025-01-09","2025-01-10")), [])
        self.assertEqual(list(sessions("2025-07-03","2025-07-05")), [])

    def test_cash_open_uses_only_closed_bars_and_rejects_two_sided_sweeps(self):
        bars = {t: dict(h=105, l=95, c=100, volume=10, taker_buy=7) for t in (0, QUARTER, 2*QUARTER)}
        bars[2*QUARTER].update(h=110, l=100, c=108)
        event = opportunity(bars, 0, "acceptance")
        self.assertEqual((event["at"], event["side"], event["stop"]), (3*QUARTER, 1, 100))
        bars[2*QUARTER].update(h=110, l=94, c=98, taker_buy=2)
        self.assertIsNone(opportunity(bars, 0, "failed-break"))
        bars[2*QUARTER]["l"] = 97
        self.assertEqual(opportunity(bars, 0, "failed-break")["side"], -1)

    def test_auction_ambiguous_bar_stops_first_and_late_gap_cancels(self):
        symbol = "BTCUSDT"
        tape = SimpleNamespace(funding={symbol: {}}, mark={symbol: {}})
        event = dict(at=0, side=1, stop=99, symbol=symbol)
        bars = {0:dict(o=100, h=110, l=97), QUARTER:dict(o=98, h=98, l=97)}
        observed = closeout(bars,tape,event,3.,False)
        self.assertEqual((observed["reason"], observed["ended"]), ("stop", QUARTER))
        self.assertAlmostEqual(observed["net"], -1.)
        self.assertAlmostEqual(observed["gross"]-observed["fees"]-observed["slippage"], observed["net"])
        self.assertIsNone(closeout(bars,tape,event,3.,True))

    def test_resting_partial_ignores_fill_minute_target_and_costs_gap(self):
        tape = SimpleNamespace(funding={"BTCUSDT":{}},mark={})
        event = dict(at=0,symbol="BTCUSDT",side=1,limit=100.,stop=99.)
        bars = {0:dict(o=101.,h=103.,l=99.9,volume=100.,buy=10.),
                60:dict(o=98.,h=99.,l=97.,volume=100.,buy=10.)}
        r = resting(bars,tape,event,False)
        self.assertEqual((r["quantity"],r["filled_at"],r["ended"],r["reason"]), (.9,0,60,"gap-stop"))
        self.assertLess(r["exit_price"],98.)
        self.assertAlmostEqual(r["net"],r["gross"]-r["fees"]-r["slippage"])

    def test_shallow_touch_is_unfilled_until_penetration_and_limit_expires(self):
        tape = SimpleNamespace(funding={"BTCUSDT":{}},mark={})
        event = dict(at=0,symbol="BTCUSDT",side=-1,limit=100.,stop=101.)
        bars = {t:dict(o=99.9,h=100.,l=99.8,volume=1000.,buy=500.) for t in range(0,3*QUARTER+1,60)}
        bars[3*QUARTER]["h"]=102.
        missed = resting(bars,tape,event,True)
        shallow = resting(bars,tape,event,True,shallow=True)
        self.assertEqual((missed["quantity"],missed["reason"]),(0.,"unfilled"))
        self.assertEqual((shallow["filled_at"],shallow["reason"]),(QUARTER,"stop"))
        self.assertAlmostEqual(shallow["net"],-1.)

    def test_online_regime_observes_completed_hour_only(self):
        closes={h*HOUR:{"c":100*(1.002**h)} for h in range(210)}
        tape=SimpleNamespace(symbols=["BTCUSDT"],trade={"BTCUSDT":closes})
        before=market_states(tape)
        closes[200*HOUR]["c"]=1.
        after=market_states(tape)
        self.assertEqual(before[200*HOUR],after[200*HOUR])
        self.assertNotEqual(before[201*HOUR],after[201*HOUR])

    def test_online_labels_wait_for_embargo_and_expire(self):
        book=OnlineHistory()
        book.observe(0,"runner",1,False,1.)
        book.advance(LAG-1)
        self.assertEqual(book.score("runner",1,False),(0,0.,0.))
        book.advance(LAG)
        self.assertEqual(book.score("runner",1,False)[0],1)
        self.assertGreater(book.score("runner",1,False)[2],book.score("runner",-1,False)[2])
        book.advance(MEMORY+1)
        self.assertEqual(book.score("runner",1,False),(0,0.,0.))
        self.assertIsNone(rule_priority("C2_DONCHIAN",-1,True))

    def test_native_rank_uses_only_finalized_exits_and_prices_known_at_decision(self):
        now=100*HOUR
        tape=SimpleNamespace(trade={"ETHUSDT":{now-HOUR:{"c":100.},now:{"c":800.}}})
        signal=SimpleNamespace(engine="C2_DONCHIAN",symbol="ETHUSDT",side=1,fill_relative=True,stop=2.)
        row=dict(created=now-30*HOUR,engine=signal.engine,symbol=signal.symbol,alignment=1,expansion=False,
                 value=2.,friction=.175,published=now+1)
        result=statistics([row],[signal],1,False,tape,now)[0]
        self.assertEqual((result["n"],result["score"]),(0,0.))
        self.assertAlmostEqual(result["cost"],.175)
        row["published"]=now
        self.assertGreater(statistics([row],[signal],1,False,tape,now)[0]["score"],0.)

    def test_liquidation_log_uses_stablecoin_decimals_and_indexed_collateral(self):
        debt=next(iter(DEBT))
        topic=lambda address:"0x"+address[2:].rjust(64,"0")
        fields=[25001*10**DEBT[debt],12*10**18,31,1]
        raw=dict(address=POOL,topics=[TOPIC,topic(COLLATERAL[0]),topic(debt),topic(POOL)],
                 data="0x"+"".join(f"{v:064x}" for v in fields),transactionHash="0xabc",
                 logIndex="0x2",blockNumber="0x3",timeStamp=hex(HOUR))
        event=normalized(raw)
        self.assertEqual((event["paid_units"],event["index"],event["receive_a_token"]),(str(fields[0]),2,True))
        self.assertEqual(forced_hours([event],[0,HOUR,2*HOUR]),{HOUR})
        raw["topics"][1]=topic(debt)
        self.assertIsNone(normalized(raw))

    def test_forced_flow_threshold_uses_only_prior_positive_hours(self):
        debt=next(iter(DEBT))
        events=[dict(timestamp=h*HOUR,debt=debt,paid_units=str(amount*10**DEBT[debt]))
                for h,amount in enumerate([50000]*8+[26000,60000])]
        self.assertEqual(forced_hours(events,[i*HOUR for i in range(10)]),{i*HOUR for i in [0,1,2,3,4,5,6,7,9]})

    def test_pool_delta_decodes_both_directions_and_uint_boundaries(self):
        for n in (-2**255,-1,0,123456789,2**255-1):
            self.assertEqual(signed(f"{n%(1<<256):064x}"),n)
