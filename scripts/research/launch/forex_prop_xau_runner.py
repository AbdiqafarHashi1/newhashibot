"""Replay the one-position XAUUSD runner and its causal GBPJPY fallback."""
import gzip
import json
from math import ceil

from forex_prop_adaptive_campaign import AdaptiveAccount, RISK, profile_summary
from forex_prop_adaptive_entries import BREAKOUT
from forex_prop_stage_campaign import (
    CAPITAL, COMMISSION, CONTRACTS, DEV, END, ROOT, TICKS, Tape, cohorts, executable,
    month_starts, timestamp,
)
from forex_prop_stage_entries import load_quotes
from forex_prop_xau_entries import build_symbol_orders, fallback_orders, setup_summary

OUT = ROOT / 'docs/research/forex-prop-xau-runner-20261207'
TRADED_SYMBOLS = frozenset(('XAUUSD','GBPJPY'))


class RunnerAccount(AdaptiveAccount):
    profit_cap = CAPITAL*.0135
    instant_target = .0475
    trail_atr_multiple = 1.2

    def __init__(self, start, end, stage, target, tape, orders, atr15):
        super().__init__(start,end,stage,target,tape,orders,atr15)
        self.last_entry_utc = None

    def trade_rules(self, order):
        return RISK[self.stage],None,1.

    def try_order(self, order, bar, conversion, equity, index=0):
        if (order.source!=BREAKOUT or order.symbol not in TRADED_SYMBOLS
                or self.positions or self.last_entry_utc==self.current_day):
            return False
        handled=super().try_order(order,bar,conversion,equity,index)
        if order.symbol in self.positions:
            self.last_entry_utc=self.current_day
        return handled

    def enter_orders(self, at, quotes, conversion, equity):
        order=self.offers.get(at)
        if order is not None:
            if order.symbol in quotes:
                if not self.try_order(order,quotes[order.symbol],conversion,equity):
                    self.counters['one_position_or_utc_entry_limit'] += 1
            else:
                self.counters['market_attempt_no_open_quote'] += 1
        return set()

    def pause_for_profit(self):
        return self.only_instant and self.profit_pause_day==self.current_day

    def latch_profit_day(self):
        if self.profit_pause_day!=self.current_day:
            self.profit_pause_day=self.current_day
            self.counters['utc_profit_guard_days'] += 1

    def opening_policy(self, quotes, conversion):
        super().opening_policy(quotes,conversion)
        if not self.only_instant:
            return
        if self.mark(quotes,0,conversion)>=self.utc_open_equity+self.profit_cap-1e-7:
            self.latch_profit_day()
        if self.pause_for_profit():
            self.flatten(quotes,conversion,0,'UTC_EQUITY_PROFIT_CAP')

    def cap_fill_price(self, position, favorable, conversion):
        symbol,side=position.order.symbol,position.order.side
        factor=conversion if symbol.endswith('JPY') else 1.
        remaining=self.utc_open_equity+self.profit_cap-self.balance
        gain=(remaining/position.lots+2*COMMISSION)/(CONTRACTS[symbol]*factor)
        tick=TICKS[symbol]
        threshold=side*ceil((side*position.entry+gain)/tick-1e-8)*tick
        return threshold if side*(executable(favorable,side,symbol)-threshold)>=-1e-8 else None

    def process_position(self, symbol, bar, conversion, entered_intrabar=False):
        p=self.positions[symbol]
        side=p.order.side
        values=bar.bid if side>0 else bar.ask
        adverse,favorable=(values[2],values[1]) if side>0 else (values[1],values[2])
        if self.only_instant and not entered_intrabar and side*(adverse-p.stop)>0:
            capped=self.cap_fill_price(p,favorable,conversion)
            if capped is not None:
                self.latch_profit_day()
                self.exit(symbol,capped,conversion,'UTC_EQUITY_PROFIT_CAP')
                return
        super().process_position(symbol,bar,conversion,entered_intrabar)

    def exit(self, symbol, price, conversion, reason):
        if self.at//1440!=self.positions[symbol].at//1440:
            self.counters['exit_on_later_utc_date'] += 1
        super().exit(symbol,price,conversion,reason)

    def final_mark(self, quotes, conversion):
        super().final_mark(quotes,conversion)
        if self.only_instant and self.balance>=self.utc_open_equity+self.profit_cap-1e-7:
            self.latch_profit_day()


def replay_lineup(tape, orders, atr):
    def replay(start,end,stage,target=.10):
        return RunnerAccount(start,end,stage,target,tape,orders,atr).run()

    results=[replay(start,END,'PHASE_1',target) for target in (.08,.10) for start in cohorts()]
    months=month_starts(DEV,END)
    for start,end in zip(months,months[1:]+[END]):
        results.extend(replay(start,end,stage) for stage in ('FUNDED','INSTANT'))
    results.extend(replay(DEV,END,stage) for stage in ('FUNDED','INSTANT'))
    return dict(setups=setup_summary(orders), profile_summary=profile_summary(results),results=results)


def main():
    quotes,manifests=load_quotes(('XAUUSD','GBPJPY','USDJPY'))
    tape=Tape(quotes)
    gold,gold_atr=build_symbol_orders('XAUUSD',quotes['XAUUSD'],tape.clock,timestamp(DEV))
    gbp,gbp_atr=build_symbol_orders('GBPJPY',quotes['GBPJPY'],tape.clock,timestamp(DEV))
    fallback=fallback_orders(gold,gbp)
    atr={'XAUUSD':gold_atr,'GBPJPY':gbp_atr}
    variants={'XAUUSD':replay_lineup(tape,gold,atr),
              'XAUUSD_WITH_GBPJPY_FALLBACK':replay_lineup(tape,{**gold,**fallback},atr)}
    payload=dict(schema='forex-prop-xau-runner/v1',sources=manifests,variants=variants,
                 fallback_minutes=sorted(fallback),fallback_rule='14:00_UTC_ON_NO_XAU_SETUP_DAY')
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(
        json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    print('Setups',json.dumps(setup_summary({**gold,**fallback})),flush=True)
    for name,result in variants.items():
        print(name,json.dumps(result['profile_summary']),flush=True)


if __name__=='__main__':
    main()
