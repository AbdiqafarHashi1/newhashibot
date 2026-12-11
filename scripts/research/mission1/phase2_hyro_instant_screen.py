"""Hyro Instant first-cycle research: static loss floors and fully closed trade-day accounting.
Hourly Binance USD-M proxy, not actual Bybit execution, contract qualification or payout authority.
No automatic debits, no assumed provider approval, no live connections.
"""
from collections import Counter
from statistics import median
import crypto_prop_2step_campaign as campaign
from crypto_prop_2step_data import HOUR
from crypto_prop_ten_coin import TenCoinCampaign, DAY

INITIAL=campaign.CAPITAL
TARGET=.03
LEVERAGE=5.0 # modeled, conservative; actual symbol limits and margin are provider evidence
MAX_NOTIONAL=2.0*INITIAL
MAX_MARGIN=.25*INITIAL

def qualifying_trade(notional,gross):
    return notional>=.05*INITIAL and abs(gross)>=.01*notional

class InstantCampaign(TenCoinCampaign):
    def __init__(self,*args,risk):
        super().__init__(*args)
        self.risk_ceiling=risk
        self.qualifying_days=set()
        self.partial_trades={}
        self.warnings=0
        self.target_at=None
        self._entry_risk=0.
        self.max_exposure=0.
        self.max_margin=0.
    def fail(self,reason,value,at):
        if not self.failure:
            self.failure,self.failure_at,self.failure_equity=reason,at,value
    def observe(self,value,at,peak=True):
        self.last_equity=value
        self.min_equity=min(self.min_equity,value)
        if peak:self.peak=max(self.peak,value)
        self.drawdown=max(self.drawdown,(self.peak-value)/self.peak)
        if value<INITIAL*.95-1e-7:self.fail('MODEL_STATIC_LOSS',value,at)
        elif value<self.day_open-.03*INITIAL-1e-7:self.fail('MODEL_DAILY_LOSS',value,at)
        elif value<=self.day_open-.025*INITIAL:self.paused=True
    def risk_fraction(self,equity):
        return self._entry_risk
    def enter(self,signal,quotes,marks):
        if self.failure or self.locked or self.paused:return
        if signal.symbol not in ('BTCUSDT','ETHUSDT') and any(s not in ('BTCUSDT','ETHUSDT') for s in self.positions):
            self.counters['beta_slot_rejected']+=1
            return
        equity=self.equity(marks,'o')
        _,fill,stop=self.entry_prices(signal,quotes)
        side=signal.side
        exit_stop=stop*(1-side*campaign.SLIP)
        loss=side*(fill-exit_stop)+campaign.TAKER*(fill+exit_stop)
        if loss<=0 or fill<=0 or stop<=0 or equity<=0:return
        gross=sum(p.quantity*marks[s]['o'] for s,p in self.positions.items())
        reserved=sum(p.quantity*(max(0.,p.signal.side*(marks[s]['o']-p.stop*(1-p.signal.side*campaign.SLIP)))+
                                campaign.TAKER*p.stop) for s,p in self.positions.items())
        headroom=equity-max(.95*INITIAL,self.day_open-.03*INITIAL)
        notional_room=.9*min(MAX_NOTIONAL,MAX_MARGIN*LEVERAGE)-gross
        cash=min(equity*self.risk_ceiling,.9*headroom-reserved,notional_room*loss/fill)
        if cash<=0:
            self.counters['instant_headroom_rejected']+=1
            return
        self._entry_risk=cash/equity
        super().enter(signal,quotes,marks)
    def exit(self,symbol,reference,when,reason,*,fraction=1.):
        super().exit(symbol,reference,when,reason,fraction=fraction)
        t=self.trades[-1]
        key=(symbol,t['opened'])
        net,gross,notional=self.partial_trades.pop(key,(0.,0.,0.))
        net+=t['net']
        gross+=t['side']*(t['exit']-t['entry'])*t['quantity']
        notional+=t['entry']*t['quantity']
        if symbol in self.positions:self.partial_trades[key]=(net,gross,notional)
        else:
            if qualifying_trade(notional,gross):self.qualifying_days.add(when//DAY)
            if net<-.02*INITIAL:
                self.warnings+=1
                if self.warnings>=2:self.fail('MODEL_SECOND_TRADE_WARNING',self.balance,when)
    def check_exposure(self,marks,field,at):
        gross=sum(p.quantity*marks[s][field] for s,p in self.positions.items())
        self.max_exposure=max(self.max_exposure,gross)
        self.max_margin=max(self.max_margin,gross/LEVERAGE)
        if gross>MAX_NOTIONAL or gross/LEVERAGE>MAX_MARGIN:
            self.fail('MODEL_EXPOSURE_BOUND',self.equity(marks,'o'),at)
    def check_target(self,quotes,field,at):
        if self.failure or self.locked or len(self.qualifying_days)<3:return
        if self.liquidation_value(quotes,field)<INITIAL*(1+TARGET):return
        self.flatten(quotes,field,at,'INSTANT_TARGET_REVIEW')
        self.observe(self.balance,at)
        if not self.failure and not self.positions and self.balance>=INITIAL*(1+TARGET) and .8*min(self.balance-INITIAL,.05*INITIAL)>=25:
            self.locked=True
            self.target_at=at
    def step(self,at):
        if self.locked or self.failure:return
        self.at=at
        quotes,marks=self.tape.prices(at)
        day=at//DAY
        self.month=campaign.iso(at)[:7]
        if self.day!=day:
            self.day,self.day_open,self.paused=day,self.equity(marks,'o'),False
        self.fund(marks)
        self.opening_stops(quotes)
        self.observe(self.equity(marks,'o'),at)
        self.check_exposure(marks,'o',at)
        self.check_target(quotes,'o',at)
        if self.failure or self.locked:return
        if not self.paused:
            for signal in self.signals.get(at,()):self.enter(signal,quotes,marks)
        self.check_exposure(marks,'h',at+HOUR)
        self.observe(self.adverse_bound(quotes,marks),at+HOUR,peak=False)
        if self.failure:return
        self.interval_exits(quotes,at+HOUR)
        self.observe(self.equity(marks,'c'),at+HOUR)
        self.check_target(quotes,'c',at+HOUR)
        self.monthly['ending_balance']=self.balance
        self.monthly['ending_equity']=self.last_equity

def screen(tape,all_offers,trail,months,end,portfolios,costs):
    rows=[]
    for cost,(fee,slip) in costs.items():
        campaign.TAKER,campaign.SLIP=fee,slip
        for book,engines in portfolios.items():
            offers={at:[s for s in group if s.engine in engines] for at,group in all_offers.items()}
            for risk in (.0025,.0035):
                for horizon in (30,90):
                    cohort=[]
                    for start in months:
                        if start+horizon*DAY>end:continue
                        sim=InstantCampaign(tape,offers,trail,start,start+horizon*DAY,'FUNDED',risk=risk)
                        r=sim.run()
                        cohort.append({'start':start,'days_to_review':(sim.target_at-start)/DAY if sim.target_at is not None else None,
                            'qualifying_days':len(sim.qualifying_days),'trade_warnings':sim.warnings,'failure':r['failure'],
                            'entries':len(r['entries']),'entries_by_engine':dict(Counter(x['engine'] for x in r['entries'])),
                            'zero_entries':not r['entries'],'equity':r['equity'],'balance':r['balance'],'drawdown':r['drawdown'],
                            'sampled_max_notional':sim.max_exposure,'modeled_max_margin':sim.max_margin,
                            'model_review_net_80pct':.8*min(r['balance']-INITIAL,.05*INITIAL) if sim.target_at is not None else None})
                    times=[x['days_to_review'] for x in cohort if x['days_to_review'] is not None]
                    row={'portfolio':book,'engines':engines,'cost':cost,'risk_pct':risk*100,'horizon_days':horizon,
                        'starts':len(cohort),'target_and_first_day_review':len(times),'median_days':median(times) if times else None,
                        'failed':dict(Counter(x['failure'] for x in cohort if x['failure'])),'cohorts':cohort}
                    rows.append(row)
                    print('INSTANT',book,cost,risk,horizon,len(times),len(cohort),flush=True)
    return {'schema':'hyro-instant-first-cycle-proxy/v1','results':rows,
        'limitations':['Uses hourly Binance mark/trade data, not Bybit quotes or actual provider fills.',
                       'Fixed 5x modeled leverage, conservative intrabar exposure bound, no provider order/lot validation.',
                       'First review only; no payout confirmation or post-debit repeat-cycle simulation.',
                       '3% internal target, not provider target. Third-party automation permission remains required.',
                       'No live activation or deployment.']}
