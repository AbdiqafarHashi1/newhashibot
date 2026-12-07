"""Replay the pure H1/M15 pullback and lot-valid split runner."""
from dataclasses import dataclass,replace
from math import floor
import gzip
import json

from forex_prop_adaptive_campaign import EquityCappedAccount,RISK,profile_summary
from forex_prop_stage_campaign import (
    CAPITAL,DEV,END,ROOT,TICKS,Tape,cohorts,executable,month_starts,timestamp,
)
from forex_prop_stage_entries import load_quotes
from forex_prop_trend_pullback_entries import HOLIDAYS,SETUP,SYMBOLS,build_entries
from forex_prop_xau_runner import equity_exit_price

OUT=ROOT/'docs/research/forex-prop-trend-pullback-20261207'


@dataclass(frozen=True)
class Partial:
    at: int
    price: float
    lots: float
    net: float


class TrendPullbackAccount(EquityCappedAccount):
    profit_cap=CAPITAL*.0125
    instant_target=.0475
    liquidation_minute=1110
    liquidation_counter='trend_pullback'

    def __init__(self,start,end,stage,target,tape,orders,atr15):
        super().__init__(start,end,stage,target,tape,orders,atr15)
        self.partials={}
        self.position_bar=None
        self.only_position_in_bar=False
        self.instant_reward_threshold=None
        self.instant_max_closed_profit=0.

    def trade_rules(self, order):
        return RISK[self.stage],None,None

    def size_lots(self, maximum):
        return floor(max(0.,maximum)*50+1e-8)/50

    def timed_exit_reason(self, position):
        return 'PULLBACK_18_30_UTC'

    def try_order(self, order, bar, conversion, equity, index=0):
        if (self.current_day in HOLIDAYS or not 420<=self.at%1440<=990
                or order.source!=SETUP or order.symbol not in SYMBOLS
                or order.symbol in self.positions or len(self.positions)>=2):
            return False
        side=order.side
        entry=executable((bar.ask if side>0 else bar.bid)[0],-side,order.symbol)
        distance=side*(entry-order.stop)
        if distance<=0:
            self.counters['open_already_beyond_structural_stop'] += 1
            return True
        spread=bar.ask[0]-bar.bid[0]
        if distance<3*spread:
            order=replace(order,stop=entry-side*3*spread)
        handled=super().try_order(order,bar,conversion,equity,index)
        if order.symbol in self.positions:
            p=self.positions[order.symbol]
            self.entries[-1].update(entry=p.entry,stop=p.stop,spread=spread,partial_trigger_r=1.2)
            if distance<3*spread:
                self.counters['spread_floor_widened_fills'] += 1
        return handled

    def partial_trigger(self, position):
        return position.entry+position.order.side*1.2*position.entry_distance

    def opening_policy(self, quotes, conversion):
        super().opening_policy(quotes,conversion)
        if self.profit_pause(quotes,conversion,0):
            return
        for symbol,p in self.positions.items():
            bar=quotes.get(symbol)
            if bar is None or symbol in self.partials:
                continue
            side=p.order.side
            quote=(bar.bid if side>0 else bar.ask)[0]
            if side*(quote-self.partial_trigger(p))>=0:
                p.favorable=quote if p.favorable is None else side*max(side*quote,side*p.favorable)
                self.close_half(p,quote,conversion)

    def stop_risk(self,p,conversion):
        fill=executable(p.stop,p.order.side,p.order.symbol)
        return max(0.,-self.net(p,fill,conversion))

    def close_half(self,p,quote,conversion):
        symbol,side=p.order.symbol,p.order.side
        price=executable(quote,side,symbol)
        lots=round(p.lots/2,2)
        p.lots=lots
        net=self.net(p,price,conversion)
        self.book(net)
        self.partials[symbol]=Partial(self.at,price,lots,net)
        p.margin/=2
        p.stop=side*floor((side*p.entry-.25*p.entry_distance)/TICKS[symbol]+1e-8)*TICKS[symbol]
        p.initial_risk=self.stop_risk(p,conversion)
        self.counters['partial_fills'] += 1

    def tighten_runner(self,p,conversion):
        symbol,side=p.order.symbol,p.order.side
        readings=self.atr15.get(symbol,{})
        atr=readings.get(self.at+5) or readings.get(self.at)
        if atr:
            stop=side*floor((side*p.favorable-1.5*atr)/TICKS[symbol]+1e-8)*TICKS[symbol]
            if side*(stop-p.stop)>0:
                p.stop=stop
                p.initial_risk=self.stop_risk(p,conversion)
                self.counters['runner_trail_updates'] += 1

    def cap_price(self,p,favorable,conversion):
        if not self.only_instant or not self.only_position_in_bar:
            return None
        remaining=self.utc_open_equity+self.profit_cap-self.balance
        return equity_exit_price(p,favorable,conversion,remaining)

    def exit_on_cap(self,symbol,price,conversion):
        self.latch_profit_day()
        self.exit(symbol,price,conversion,'UTC_EQUITY_PROFIT_CAP')

    def process_position(self,symbol,bar,conversion,entered_intrabar=False):
        if self.position_bar!=self.at:
            self.position_bar=self.at
            self.only_position_in_bar=len(self.positions)==1
        p=self.positions[symbol]
        side=p.order.side
        quotes=bar.bid if side>0 else bar.ask
        adverse,favorable=(quotes[2],quotes[1]) if side>0 else (quotes[1],quotes[2])
        if side*(adverse-p.stop)<=0:
            super().process_position(symbol,bar,conversion,entered_intrabar)
            return
        p.favorable=favorable if p.favorable is None else side*max(side*favorable,side*p.favorable)
        capped=self.cap_price(p,favorable,conversion)
        if symbol in self.partials:
            if capped is not None:
                self.exit_on_cap(symbol,capped,conversion)
            elif self.partials[symbol].at!=self.at:
                self.tighten_runner(p,conversion)
            return
        partial_trigger=self.partial_trigger(p)
        partial_reached=side*(favorable-partial_trigger)>=0
        if capped is not None and (not partial_reached or
                                  side*(capped-executable(partial_trigger,side,symbol))<=0):
            self.exit_on_cap(symbol,capped,conversion)
        elif partial_reached:
            quote=side*max(side*partial_trigger,side*quotes[0])
            self.close_half(p,quote,conversion)
            remaining_cap=self.cap_price(p,favorable,conversion)
            if remaining_cap is not None:
                self.exit_on_cap(symbol,remaining_cap,conversion)

    def exit(self,symbol,price,conversion,reason):
        p=self.positions[symbol]
        leg=self.partials.pop(symbol,None)
        if self.at//1440!=p.at//1440:
            self.counters['exit_on_later_utc_date'] += 1
        if reason=='STOP' and leg:
            reason='RUNNER_STOP'
        super().exit(symbol,price,conversion,reason)
        if leg:
            trade=self.trades[-1]
            trade.update(lots=round(p.lots+leg.lots,2),
                         runner_net=trade['net'],partial_at=leg.at,partial_price=leg.price,
                         partial_lots=leg.lots,partial_net=leg.net,net=leg.net+trade['net'])

    def should_lock(self, monthly_profit):
        if self.only_instant:
            profit=self.balance-CAPITAL
            self.instant_max_closed_profit=max(self.instant_max_closed_profit,profit)
            if profit>=CAPITAL*self.instant_target-1e-7 and self.instant_reward_threshold is None:
                self.instant_reward_threshold=dict(at=self.at,gross=profit,
                    best_day_ratio=max(self.cycles.values(),default=0.)/profit)
        return super().should_lock(monthly_profit)

    def run(self):
        result=super().run()
        if self.only_instant:
            result.update(instant_reward_threshold=self.instant_reward_threshold,
                          instant_max_closed_profit=self.instant_max_closed_profit)
        result['open_partials']=[dict(symbol=symbol,**vars(partial)) for symbol,partial in self.partials.items()]
        return result


def main():
    quotes,manifests=load_quotes(SYMBOLS)
    tape=Tape(quotes)
    orders,atr15,signals,blocked=build_entries(quotes,tape.clock,timestamp(DEV))

    def replay(start,end,stage,target=.10):
        return TrendPullbackAccount(start,end,stage,target,tape,orders,atr15).run()
    results=[replay(start,END,'PHASE_1',target) for target in (.08,.10) for start in cohorts()]
    months=month_starts(DEV,END)
    for start,end in zip(months,months[1:]+[END]):
        results.extend(replay(start,end,stage) for stage in ('FUNDED','INSTANT'))
    results.extend(replay(DEV,END,stage) for stage in ('FUNDED','INSTANT'))
    payload=dict(schema='forex-prop-trend-pullback-split/v1',sources=manifests,signals=signals,
                 holidays=sorted(str(d) for d in HOLIDAYS),holiday_signals_blocked=blocked,
                 profiles=profile_summary(results),results=results)
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(
        json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    print('Signals',json.dumps(signals),flush=True)
    print('Challenge',json.dumps(payload['profiles']),flush=True)


if __name__=='__main__':
    main()
