"""Sequential Crypto Prop benchmark with archived perpetual funding."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
import gzip
import json
from pathlib import Path
from statistics import median

from crypto_prop_2step_data import HOUR, MONTHS, SYMBOLS, epoch, load_campaign, monthly_end
from crypto_prop_2step_signals import DAY,DONCHIAN,make_signals

CAPITAL=25_000.
TAKER=.0006
SLIP=.0005
RISK={'PHASE_1':.0125,'PHASE_2':.01,'FUNDED':.005}
TARGETS={'PHASE_1':.08,'PHASE_2':.05}
START,END=epoch('2025-01-01'),epoch('2026-12-01')
OUT=Path(__file__).resolve().parents[3]/'docs/research/crypto-prop-2step-campaign-20261207'


def iso(at):
    return datetime.fromtimestamp(at,timezone.utc).isoformat() if at is not None else None


@dataclass
class Position:
    signal: object
    opened: int
    entry: float
    quantity: float
    stop: float
    distance: float
    target: float | None
    entry_fee: float
    entry_slip: float
    favorable: float
    carry: float=0.
    protected: bool=False


class Tape:
    def __init__(self, sources, symbols=SYMBOLS):
        self.symbols=symbols
        self.trade=sources['klines']
        self.mark=sources['markPriceKlines']
        self.funding=sources['fundingRate']

    def prices(self, at):
        return ({s:self.trade[s][at] for s in self.symbols},{s:self.mark[s][at] for s in self.symbols})


class Campaign:
    risk=RISK
    daily_breaker=.025
    funded_profit=.0505

    def runner_policy(self, engine):
        return (1.5,2.2) if engine==DONCHIAN else None

    def fixed_reward(self,engine):
        return None if self.runner_policy(engine) else 2.5

    def break_even_trigger(self,engine):
        runner=self.runner_policy(engine)
        return runner[0] if runner else 1.35

    def btc_blocks(self,signal):
        btc=self.tape.trade['BTCUSDT'][self.at-HOUR]
        return signal.symbol!='BTCUSDT' and signal.side*(btc['c']/btc['o']-1)<-.02-1e-12

    def entry_prices(self,signal,quotes):
        opening=quotes[signal.symbol]['o']
        fill=opening*(1+signal.side*SLIP)
        stop=fill-signal.side*signal.stop if signal.fill_relative else signal.stop
        return opening,fill,stop

    def __init__(self,tape,signals,trail,start,end,initial):
        self.tape,self.signals,self.trail=tape,signals,trail
        self.start,self.end,self.initial=start,end,initial
        self.stage=initial
        self.ready=start
        self.balance=self.peak=self.day_open=CAPITAL
        self.drawdown=0.
        self.at=start
        self.day=None
        self.month=None
        self.month_net=0.
        self.paused=False
        self.locked=False
        self.positions={}
        self.entries=[]
        self.trades=[]
        self.phases=[]
        self.payouts=[]
        self.months=defaultdict(Counter)
        self.counters=Counter()
        self.failure=None
        self.failure_equity=None
        self.last_equity=CAPITAL

    @property
    def monthly(self):
        return self.months[self.month]

    def book(self, amount, kind):
        self.balance+=amount
        self.month_net+=amount
        self.monthly[kind]+=amount
        self.monthly['trading_net']+=amount

    def floating(self,p,price):
        return p.signal.side*(price-p.entry)*p.quantity

    def equity(self, marks, field):
        return self.balance+sum(self.floating(p,marks[s][field]) for s,p in self.positions.items())

    def liquidation_value(self, quotes, field):
        return self.balance+sum(self.floating(p,quotes[s][field]*(1-p.signal.side*SLIP))
                                -quotes[s][field]*(1-p.signal.side*SLIP)*p.quantity*TAKER
                                for s,p in self.positions.items())

    def observe(self,value,at,peak=True):
        self.last_equity=value
        if peak:
            self.peak=max(self.peak,value)
        self.drawdown=max(self.drawdown,(self.peak-value)/self.peak)
        if value<CAPITAL*.90-1e-7:
            self.failure='STATIC_LOSS'
        elif value<self.day_open-CAPITAL*.05-1e-7:
            self.failure='DAILY_LOSS'
        if self.failure:
            self.failure_at,self.failure_equity=at,value
        if not self.paused and value<=self.day_open-CAPITAL*self.daily_breaker+1e-7:
            self.paused=True
            self.counters['daily_breaker_dates']+=1

    def fund(self,marks):
        for symbol,p in self.positions.items():
            record=self.tape.funding[symbol].get(self.at)
            if record is not None:
                _,rate=record
                delta=-p.signal.side*rate*marks[symbol]['o']*p.quantity
                p.carry+=delta
                self.book(delta,'funding')
                self.counters['funding_events']+=1

    def risk_fraction(self, equity):
        return self.risk[self.stage]

    def enter(self,signal,quotes,marks):
        symbol,side=signal.symbol,signal.side
        if len(self.positions)>=2 or symbol in self.positions:
            self.counters['concurrency_rejected']+=1
            return
        if self.btc_blocks(signal):
            self.counters['btc_guard_rejected']+=1
            return
        opening,fill,stop=self.entry_prices(signal,quotes)
        distance=side*(fill-stop)
        if distance<=0 or stop<=0:
            self.counters['open_beyond_stop']+=1
            return
        exit_at_stop=stop*(1-side*SLIP)
        risk_per_unit=side*(fill-exit_at_stop)+TAKER*(fill+exit_at_stop)
        equity=self.equity(marks,'o')
        gross=sum(marks[s]['o']*p.quantity for s,p in self.positions.items())
        risk_budget=equity*self.risk_fraction(equity)
        quantity=min(risk_budget/risk_per_unit,(10*equity-gross)/fill)
        if quantity<=0:
            self.counters['margin_rejected']+=1
            return
        if quantity<risk_budget/risk_per_unit-1e-9:
            self.counters['ten_x_clipped']+=1
        fee=fill*quantity*TAKER
        reward=self.fixed_reward(signal.engine)
        p=Position(signal,self.at,fill,quantity,stop,distance,
                   fill+side*reward*distance if reward is not None else None,
                   fee,abs(fill-opening)*quantity,fill)
        self.positions[symbol]=p
        self.book(-fee,'fees')
        self.entries.append(dict(at=self.at,stage=self.stage,symbol=symbol,engine=signal.engine,
                                 side=side,entry=fill,stop=stop,quantity=quantity,
                                 risk_pct=100*risk_per_unit*quantity/equity))
        self.monthly['entries']+=1

    def exit(self,symbol,reference,when,reason,*,fraction=1.):
        p=self.positions[symbol]
        quantity=p.quantity*fraction
        entry_fee,entry_slip,carry=p.entry_fee*fraction,p.entry_slip*fraction,p.carry*fraction
        side=p.signal.side
        fill=reference*(1-side*SLIP)
        fee=fill*quantity*TAKER
        gross=side*(fill-p.entry)*quantity
        self.book(gross,'price_pnl')
        self.book(-fee,'fees')
        slip=entry_slip+abs(fill-reference)*quantity
        self.trades.append(dict(symbol=symbol,engine=p.signal.engine,stage=self.stage,side=side,
                                opened=p.opened,closed=when,entry=p.entry,exit=fill,quantity=quantity,
                                fees=entry_fee+fee,slippage=slip,funding=carry,
                                net=gross-entry_fee-fee+carry,reason=reason,
                                cost_r=(entry_fee+fee+slip)/(p.distance*quantity)))
        if fraction==1.:
            del self.positions[symbol]
        else:
            p.quantity-=quantity
            p.entry_fee-=entry_fee
            p.entry_slip-=entry_slip
            p.carry-=carry

    def take_target(self,symbol,price,when):
        self.exit(symbol,price,when,'TARGET')
        return True

    def flatten(self,quotes,field,when,reason):
        for s in list(self.positions):
            self.exit(s,quotes[s][field],when,reason)

    def stop_touched(self,p,bar):
        side=p.signal.side
        return side*((bar['l'] if side>0 else bar['h'])-p.stop)<=0

    def opening_stops(self,quotes):
        for s,p in list(self.positions.items()):
            opening=quotes[s]['o']
            side=p.signal.side
            if side*(opening-p.stop)<=0:
                self.exit(s,opening,self.at,'OPEN_STOP')
            elif p.target is not None and side*(opening-p.target)>=0:
                self.take_target(s,p.target,self.at)

    def adverse_bound(self,quotes,marks):
        value=self.balance
        for s,p in self.positions.items():
            side=p.signal.side
            extreme=marks[s]['l'] if side>0 else marks[s]['h']
            if self.stop_touched(p,quotes[s]):
                raw=(quotes[s]['o'] if side*(quotes[s]['o']-p.stop)<=0 else p.stop)
                extreme=side*max(side*extreme,side*raw*(1-side*SLIP))
            value+=self.floating(p,extreme)
        return value

    def interval_exits(self,quotes,when):
        for s,p in list(self.positions.items()):
            side=p.signal.side
            raw=quotes[s]['o']
            favorable=quotes[s]['h'] if side>0 else quotes[s]['l']
            if self.stop_touched(p,quotes[s]):
                self.exit(s,raw if side*(raw-p.stop)<=0 else p.stop,when,
                          'TRAIL_STOP' if p.protected and p.stop!=p.entry else 'BE_STOP' if p.protected else 'STOP')
                continue
            if (p.target is not None and side*(favorable-p.target)>=0
                    and self.take_target(s,p.target,when)):
                continue
            p.favorable=side*max(side*p.favorable,side*favorable)
            runner=self.runner_policy(p.signal.engine)
            trigger=self.break_even_trigger(p.signal.engine)
            if trigger is not None and not p.protected and side*(p.favorable-p.entry)>=trigger*p.distance:
                p.stop=p.entry
                p.protected=True
                self.counters['stop_to_entry']+=1
            if runner and p.protected:
                atr=self.trail[s].get(when//(4*HOUR)*(4*HOUR))
                if atr:
                    tightened=p.favorable-side*runner[1]*atr
                    if side*(tightened-p.stop)>0:
                        p.stop=tightened
                        self.counters['runner_updates']+=1

    def funded_lock(self,quotes,field,at):
        if self.stage!='FUNDED' or self.locked or self.month_net<CAPITAL*self.funded_profit-1e-7:
            return
        self.locked=True
        self.monthly['target_locks']+=1
        self.flatten(quotes,field,at,'FUNDED_LOCK')
        if self.month_net<CAPITAL*self.funded_profit-1e-7 or self.balance-self.month_net<CAPITAL*.90-1e-7:
            self.counters['lock_without_withdrawal']+=1
            return
        gross=self.month_net
        self.payouts.append(dict(at=at,month=self.month,gross=gross,cash80=.8*gross,cash90=.9*gross))
        self.monthly['gross_debit']+=gross
        self.balance-=gross
        self.peak=max(self.balance,self.peak-gross)
        self.day_open-=gross

    def advance(self,quotes,when):
        if self.stage not in TARGETS or self.liquidation_value(quotes,'c')<CAPITAL*(1+TARGETS[self.stage])-1e-7:
            return
        self.flatten(quotes,'c',when,'PHASE_PASS')
        self.phases.append(dict(stage=self.stage,passed_at=when,ending_balance=self.balance))
        self.stage='PHASE_2' if self.stage=='PHASE_1' else 'FUNDED'
        self.balance=self.peak=self.day_open=self.last_equity=CAPITAL
        self.month_net=0.
        self.ready=when+HOUR
        self.paused=False

    def step(self,at):
        self.at=at
        quotes,marks=self.tape.prices(at)
        day,month=at//DAY,iso(at)[:7]
        if self.month!=month:
            self.month,self.month_net,self.locked=month,0.,False
        if self.day!=day:
            self.day,self.day_open,self.paused=day,self.equity(marks,'o'),False
        self.fund(marks)
        self.opening_stops(quotes)
        self.funded_lock(quotes,'o',at)
        self.observe(self.equity(marks,'o'),at)
        if self.failure:
            return
        if not self.paused and not self.locked and at>=self.ready:
            for signal in self.signals.get(at,()):
                self.enter(signal,quotes,marks)
        self.observe(self.adverse_bound(quotes,marks),at+HOUR,peak=False)
        if self.failure:
            return
        self.interval_exits(quotes,at+HOUR)
        self.funded_lock(quotes,'c',at+HOUR)
        self.observe(self.equity(marks,'c'),at+HOUR)
        self.monthly['ending_balance']=self.balance
        self.monthly['ending_equity']=self.last_equity
        if not self.failure:
            self.advance(quotes,at+HOUR)

    def run(self):
        for at in range(self.start,self.end,HOUR):
            self.step(at)
            if self.failure:
                break
        return dict(start=self.start,end=self.end,initial=self.initial,stage=self.stage,
                    balance=self.balance,equity=self.last_equity,drawdown=self.drawdown,
                    failure=self.failure,failure_at=getattr(self,'failure_at',None),failure_equity=self.failure_equity,
                    phases=self.phases,entries=self.entries,trades=self.trades,open_positions=len(self.positions),
                    payouts=self.payouts,months=dict(self.months),counters=dict(self.counters))


def summary(cases):
    phases=[[x['phases'][i]['passed_at']-x['start'] for x in cases if len(x['phases'])>i] for i in (0,1)]
    passes=[x for x in cases if len(x['phases'])==2]
    return dict(starts=len(cases),phase1_passes=len(phases[0]),full_passes=len(phases[1]),
                median_phase1_days=median(phases[0])/DAY if phases[0] else None,
                median_full_days=median(phases[1])/DAY if phases[1] else None,
                max_drawdown=max(x['drawdown'] for x in cases),
                full_paths_with_withdrawals=sum(bool(x['payouts']) for x in passes))


def main():
    sources,manifests=load_campaign()
    tape=Tape(sources)
    offers,trail,signal_counts=make_signals(tape.trade,START,END)
    print('Verified archives',len(manifests),'signals',dict(signal_counts),flush=True)
    starts=[epoch(m+'-01') for m in MONTHS if '2025-01'<=m]
    evaluation=[Campaign(tape,offers,trail,at,at+90*DAY,'PHASE_1').run() for at in starts[:20]]
    fund=[Campaign(tape,offers,trail,a,b,'FUNDED').run() for a,b in zip(starts,starts[1:]+[END])]
    continuous=Campaign(tape,offers,trail,START,END,'FUNDED').run()
    intervals=Counter(str(v[0]) for rows in tape.funding.values() for at,v in rows.items() if START<=at<END)
    receipt=dict(schema='crypto-prop-2step-c1-c3/v1',inputs=manifests,signals=signal_counts,
                 funding_intervals=intervals,challenge_summary=summary(evaluation),
                 evaluation=evaluation,funded=fund,funded_continuous=continuous)
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(json.dumps(
        receipt,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    print('Challenge',json.dumps(receipt['challenge_summary']),flush=True)
    print('Funded months',len(fund),'locks',sum(sum(m.get('target_locks',0) for m in x['months'].values()) for x in fund),
          'eligible payouts',sum(len(x['payouts']) for x in fund),flush=True)


if __name__=='__main__':
    main()
