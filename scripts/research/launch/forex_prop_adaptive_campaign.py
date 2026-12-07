"""Replay the adaptive portfolio, Challenge stages and cash reward cycles."""
from collections import Counter
from math import ceil, floor
import gzip
import json

from forex_prop_adaptive_entries import BREAKOUT, PULLBACK, SYMBOLS, build_adaptive_orders
from forex_prop_stage_campaign import (
    Account, CAPITAL, DEV, END, ROOT, TICKS, Tape, cohorts, executable,
    month_starts, statistics, timestamp,
)
from forex_prop_stage_entries import load_quotes

OUT = ROOT / 'docs/research/forex-prop-adaptive-20261207'
RISK = {'PHASE_1':.0125, 'PHASE_2':.01, 'FUNDED':.005, 'INSTANT':.005}
UTC_LOSS = CAPITAL*.025


class AdaptiveAccount(Account):
    profit_cap = CAPITAL*.0105
    instant_target = .046
    trailing_reserve = .050000001
    trail_atr_multiple = 1.5
    liquidation_minute = 1080
    liquidation_counter = 'breakout'

    def __init__(self, start, end, stage, first_target, tape, orders, atr15):
        super().__init__(start,end,stage,first_target,tape,orders,{})
        self.atr15 = atr15
        self.utc_guard_day = self.loss_pause_day = self.profit_pause_day = None
        self.utc_open_equity = CAPITAL
        self.loss_flatten_pending = False
        self.failure_equity = None

    def observe_equity(self, equity):
        super().observe_equity(equity)
        if self.failure and self.failure_equity is None:
            self.failure_equity = equity

    def trade_rules(self, order):
        if order.source==BREAKOUT:
            target={'FUNDED':1.8,'INSTANT':1.5}.get(self.stage)
            return RISK[self.stage],target,1.
        if order.source==PULLBACK:
            return RISK[self.stage],2.2 if self.stage.startswith('PHASE_') else 1.6,1.1
        return RISK[self.stage],1.25,None

    def fill_stop(self, order, entry, tick):
        stop = super().fill_stop(order,entry,tick)
        if order.stop_cap is None:
            return stop
        side = order.side
        closest = ceil((side*entry-order.stop_cap)/tick-1e-8)*tick
        return side*max(side*stop,closest)

    def sizing_limits(self, symbol, equity, risk, margin_per_lot):
        firm_room = equity-self.daily_start+CAPITAL*(.03 if self.only_instant else .05)
        guard_room = equity-self.utc_open_equity+UTC_LOSS
        return max(0.,equity)*risk,min(firm_room,guard_room),float('inf')

    def adjust_stop(self, position, favorable):
        super().adjust_stop(position,favorable)
        if position.order.source!=BREAKOUT:
            return
        side = position.order.side
        if position.favorable is None and side*(favorable-position.entry)<1.5*position.entry_distance:
            return
        position.favorable = side*max(side*favorable,
                                      side*position.favorable if position.favorable is not None else float('-inf'))
        symbol = position.order.symbol
        atr = self.atr15.get(symbol,{}).get(self.at+5) or self.atr15.get(symbol,{}).get(self.at)
        if not atr:
            return
        trail = side*floor((side*position.favorable-self.trail_atr_multiple*atr)/TICKS[symbol]+1e-8)*TICKS[symbol]
        if side*(trail-position.stop)>0:
            position.stop = trail
            self.counters['breakout_trail_updates'] += 1

    def stop_reason(self, position):
        if position.order.source==BREAKOUT and position.order.side*(position.stop-position.entry)>0:
            return 'BREAKOUT_TRAIL'
        return super().stop_reason(position)

    def timed_exit_reason(self, position):
        return 'BREAKOUT_18_UTC' if position.order.source==BREAKOUT else None

    def opening_policy(self, quotes, conversion):
        if self.utc_guard_day!=self.current_day:
            self.utc_guard_day = self.current_day
            self.utc_open_equity = self.mark(quotes,0,conversion)
        for symbol, position in list(self.positions.items()):
            due = position.at-position.at%1440+self.liquidation_minute
            reason = self.timed_exit_reason(position)
            if reason is None or self.at<due:
                continue
            bar = quotes.get(symbol)
            if bar is not None:
                side = position.order.side
                price = (bar.bid if side>0 else bar.ask)[0]
                self.exit(symbol,executable(price,side,symbol),conversion,reason)
                self.counters[self.liquidation_counter+'_delayed_time_exit'] += int(self.at>due)
            else:
                self.counters[self.liquidation_counter+'_time_exit_waiting_quotes'] += 1

    def daily_policy(self, quotes, conversion, index, equity):
        if self.loss_pause_day!=self.current_day and equity<=self.utc_open_equity-UTC_LOSS+1e-7:
            self.loss_pause_day = self.current_day
            self.loss_flatten_pending = True
            self.counters['utc_loss_breaker_days'] += 1
        if self.loss_pause_day==self.current_day or self.loss_flatten_pending:
            self.loss_flatten_pending = not self.flatten(quotes,conversion,index,'UTC_LOSS_BREAKER')
            return True
        return False

    def pause_for_profit(self):
        if super().pause_for_profit() and self.profit_pause_day!=self.current_day:
            self.profit_pause_day = self.current_day
            self.counters['utc_profit_guard_days'] += 1
        return self.profit_pause_day==self.current_day

    def enter_orders(self, at, quotes, conversion, equity):
        for order in self.offers.get(at,()):
            if order.symbol in quotes:
                if not self.try_order(order,quotes[order.symbol],conversion,equity):
                    self.counters['position_limit_rejections'] += 1
            else:
                self.counters['market_attempt_no_open_quote'] += 1
        return set()

    def should_lock(self, monthly_profit):
        if not self.only_instant:
            return super().should_lock(monthly_profit)
        profit = self.balance-CAPITAL
        if profit<CAPITAL*self.instant_target-1e-7:
            return False
        if max(self.cycles.values(),default=0)>.30*profit+1e-7:
            self.counters['instant_consistency_deferred_bars'] += 1
            return False
        return True

    def pinned_cycle(self, key):
        return self.lock_pending if self.only_instant else super().pinned_cycle(key)

    def reward_debited(self, gross):
        self.utc_open_equity -= gross

    def advance(self, quotes, conversion):
        stage = self.stage
        super().advance(quotes,conversion)
        if self.stage!=stage:
            self.utc_open_equity = CAPITAL

    def run(self):
        result = super().run()
        result['failure_equity'] = self.failure_equity
        return result


class EquityCappedAccount(AdaptiveAccount):
    """Account controls for portfolios with an equity-based Instant cap."""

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


def profile_summary(results):
    summary = statistics(results)
    for target in (.08,.10):
        runs = [r for r in results if r['initial']=='PHASE_1' and r['first_target']==target]
        summary[str(target)]['first_rewards'] = sum(bool(r['payouts']) for r in runs)
    return summary


def main():
    quotes, manifests = load_quotes(SYMBOLS)
    tape = Tape(quotes)
    orders, trail_atr, setup_funnel = build_adaptive_orders(quotes,tape.clock,timestamp(DEV))

    def replay(start, end, stage, target=.10):
        return AdaptiveAccount(start,end,stage,target,tape,orders,trail_atr).run()

    results = [replay(start,END,'PHASE_1',target) for target in (.08,.10) for start in cohorts()]
    months = month_starts(DEV,END)
    for start,end in zip(months,months[1:]+[END]):
        results.extend(replay(start,end,mode) for mode in ('FUNDED','INSTANT'))
    results.extend(replay(DEV,END,mode) for mode in ('FUNDED','INSTANT'))
    receipt = dict(schema='forex-prop-adaptive/v1',sources=manifests,signals=setup_funnel,
                   signals_total=Counter(o.source for batch in orders.values() for o in batch),
                   profile_summary=profile_summary(results),results=results)
    payload = json.dumps(receipt,separators=(',',':'),allow_nan=False).encode()
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(payload,mtime=0))
    print('Signals',json.dumps(receipt['signals_total']),flush=True)
    print('Challenge',json.dumps(receipt['profile_summary']),flush=True)


if __name__=='__main__':
    main()
