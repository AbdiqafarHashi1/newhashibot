"""Replay the M15 dual-session portfolio and stage-specific Prop cash rules."""
from collections import Counter
from dataclasses import replace
import gzip
import json

from forex_prop_adaptive_campaign import AdaptiveAccount, RISK, profile_summary
from forex_prop_m15_dual_entries import PULLBACK, SWEEP, SYMBOLS, build_orders, session
from forex_prop_stage_campaign import CAPITAL, DEV, END, ROOT, Tape, cohorts, executable, month_starts, timestamp
from forex_prop_stage_entries import load_quotes
from forex_prop_xau_runner import equity_exit_price

OUT=ROOT/'docs/research/forex-prop-m15-dual-session-20261207'


class DualSessionAccount(AdaptiveAccount):
    profit_cap=CAPITAL*.0125
    instant_target=.0475
    liquidation_minute=1110
    liquidation_counter='m15'

    def __init__(self,start,end,stage,target,tape,orders):
        super().__init__(start,end,stage,target,tape,orders,{})
        self.filled_sessions={}
        self.position_bar=None
        self.one_position_in_bar=False

    def trade_rules(self, order):
        return RISK[self.stage],2.2,1.

    def timed_exit_reason(self, position):
        return 'M15_18_30_UTC'

    def try_order(self, order, bar, conversion, equity, index=0):
        slot=session(self.at)
        if slot is None or order.symbol not in SYMBOLS or order.source not in (SWEEP,PULLBACK):
            return False
        key=(self.current_day,slot)
        if key==self.filled_sessions.get(order.symbol) or order.symbol in self.positions or len(self.positions)>=2:
            return False
        side=order.side
        entry=executable((bar.ask if side>0 else bar.bid)[0],-side,order.symbol)
        distance=side*(entry-order.stop)
        if distance<=0:
            self.counters['open_already_beyond_structural_stop'] += 1
            return True
        minimum=2.5*(bar.ask[0]-bar.bid[0])
        if distance<minimum:
            order=replace(order,stop=entry-side*minimum)
        handled=super().try_order(order,bar,conversion,equity,index)
        if order.symbol in self.positions:
            self.filled_sessions[order.symbol]=key
            self.entries[-1].update(session='LONDON' if slot==0 else 'NEW_YORK',
                                    spread=bar.ask[0]-bar.bid[0],
                                    stop=self.positions[order.symbol].stop,entry=entry)
            if distance<minimum:
                self.counters['spread_floor_widened_fills'] += 1
        return handled

    def profit_pause(self,quotes,conversion,index):
        if not self.only_instant:
            return False
        if not self.pause_for_profit() and self.mark(quotes,index,conversion)>=self.utc_open_equity+self.profit_cap-1e-7:
            self.latch_profit_day()
        if self.pause_for_profit():
            self.flatten(quotes,conversion,index,'UTC_EQUITY_PROFIT_CAP')
            return True
        return False

    def latch_profit_day(self):
        if self.profit_pause_day!=self.current_day:
            self.profit_pause_day=self.current_day
            self.counters['utc_profit_guard_days'] += 1

    def pause_for_profit(self):
        return self.only_instant and self.profit_pause_day==self.current_day

    def daily_policy(self,quotes,conversion,index,equity):
        locked=super().daily_policy(quotes,conversion,index,equity)
        return self.profit_pause(quotes,conversion,index) or locked

    def process_position(self,symbol,bar,conversion,entered_intrabar=False):
        if self.position_bar!=self.at:
            self.position_bar=self.at
            self.one_position_in_bar=len(self.positions)==1
        p=self.positions[symbol]
        side=p.order.side
        values=bar.bid if side>0 else bar.ask
        adverse,favorable=(values[2],values[1]) if side>0 else (values[1],values[2])
        if self.only_instant and self.one_position_in_bar and not entered_intrabar and side*(adverse-p.stop)>0:
            capped=equity_exit_price(p,favorable,conversion,self.utc_open_equity+self.profit_cap-self.balance)
            if capped is not None and side*(p.target-capped)>=0:
                self.latch_profit_day()
                self.exit(symbol,capped,conversion,'UTC_EQUITY_PROFIT_CAP')
                return
        super().process_position(symbol,bar,conversion,entered_intrabar)

    def exit(self,symbol,price,conversion,reason):
        if self.at//1440!=self.positions[symbol].at//1440:
            self.counters['exit_on_later_utc_date'] += 1
        super().exit(symbol,price,conversion,reason)


def main():
    quotes,manifests=load_quotes((*SYMBOLS,'USDJPY'))
    tape=Tape(quotes)
    orders,signals=build_orders(quotes,timestamp(DEV))

    def replay(start,end,stage,target=.10,offers=orders):
        return DualSessionAccount(start,end,stage,target,tape,offers).run()

    results=[replay(start,END,'PHASE_1',target) for target in (.08,.10) for start in cohorts()]
    months=month_starts(DEV,END)
    for start,end in zip(months,months[1:]+[END]):
        results.extend(replay(start,end,stage) for stage in ('FUNDED','INSTANT'))
    results.extend(replay(DEV,END,stage) for stage in ('FUNDED','INSTANT'))
    isolated={}
    for setup in (SWEEP,PULLBACK):
        selected={at:[o for o in batch if o.source==setup] for at,batch in orders.items()
                  if any(o.source==setup for o in batch)}
        isolated[setup]=[replay(start,end,'FUNDED',offers=selected)
                         for start,end in [*zip(months,months[1:]+[END]),(DEV,END)]]
    payload=dict(schema='forex-prop-m15-dual-session/v1',sources=manifests,signals=signals,
                 profiles=profile_summary(results),results=results,isolated_funded=isolated,
                 raw_setup_counts=Counter(o.source for batch in orders.values() for o in batch))
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(
        json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    print('Setups',json.dumps(payload['raw_setup_counts']),flush=True)
    print('Challenge',json.dumps(payload['profiles']),flush=True)


if __name__=='__main__':
    main()
