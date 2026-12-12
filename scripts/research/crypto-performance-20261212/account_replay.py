"""Account replay for the frozen grid. Offline historical scenarios, no orders.

Hourly marks bound open equity; trade OHLC executes brackets. This cannot
establish broker/Bybit bid-ask, tick, margin-tier or payout-review parity.
"""
from dataclasses import dataclass
from collections import Counter,defaultdict
from datetime import datetime,timezone
from statistics import median
import math

H=3600;DAY=24*H;INITIAL=25000.;FEE=.0006

@dataclass
class Position:
 symbol:int;side:int;engine:str;opened:int;entry:float;stop:float;distance:float;quantity:float
 original_quantity:float;risk:float;target:float|None;hold:int;policy:str
 net:float;gross:float=0.;funding:float=0.;fees:float=0.;favorable:float=0.;partial:bool=False;protected:bool=False

def exit_terms(policy,engine):
 if policy=='FULL_1R_48H':return 1.,48
 if policy=='FULL_2R_72H':return 2.,72
 if policy=='HALF_1R_RUN_3R_96H':return 1.,96
 if policy=='TRAIL_2ATR_120H':return None,120
 if policy=='H4_5R_768H':return 5.,768
 if policy=='CELL47_NATIVE':return (1.5 if engine=='C2_DONCHIAN' else 1.35),876000
 raise ValueError(policy)

def minimum_qualifying_trade(notional,gross):
 return notional>=.05*INITIAL-1e-8 and abs(gross)>=.01*notional-1e-8

class Account:
 def __init__(self,pack,offers,config,mode,start,end,*,cost='ordinary',risk=None,slots=None,repeat=False,ledger=False):
  self.pack,self.offers,self.config,self.mode=pack,offers,config,mode
  self.start,self.end,self.cost=start,end,cost;self.slip=.0005 if cost=='ordinary' else .001
  self.repeat=repeat;self.keep_ledger=ledger;self.positions={};self.balance=INITIAL;self.peak=INITIAL;self.drawdown=0.
  self.min_equity=INITIAL;self.max_notional=0.;self.max_margin=0.;self.max_margin_equity=0.;self.day=-1;self.day_open=INITIAL;self.day_floor=0.
  self.pause=False;self.failed=None;self.failure_at=None;self.closed=[];self.cashflows=[];self.entries=[];self.phase=0;self.phases=[];self.cycles=[]
  self.stats=Counter();self.daily=defaultdict(float);self.provider_daily=defaultdict(float);self.entry_days=set();self.qualifying_days=set();self.ready=start;self.warn=0
  self.last_symbol={};self.equity_path=[];self.phase_start=start;self.cycle_start=start;self.cycle_baseline=INITIAL;self.eligible=False
  self.funding=0.;self.fees=0.;self.last_equity=INITIAL;self.risk=risk;self.slots=slots or (10 if mode=='VIP' else 2)
  self.completed=False;self.doubled_at=None;self.close_pnl=defaultdict(float);self.objective_locks=[]
  self.leverage=10 if mode in ('PERSONAL','VIP') else 5

 def equity(self,i,field=0):
  return self.balance+sum(p.side*(self.pack['mark'][i,s,field]-p.entry)*p.quantity for s,p in self.positions.items())

 def liquidation(self,i,field):
  return self.balance+sum(p.side*(self.pack['quote'][i,s,field]*(1-p.side*self.slip)-p.entry)*p.quantity
   -FEE*self.pack['quote'][i,s,field]*(1-p.side*self.slip)*p.quantity for s,p in self.positions.items())

 def close(self,s,price,at,reason,fraction=1.):
  p=self.positions[s];quantity=p.quantity*fraction;fill=price*(1-p.side*self.slip)
  gross=p.side*(fill-p.entry)*quantity;fee=fill*quantity*FEE
  self.balance+=gross-fee;p.net+=gross-fee;p.gross+=gross;p.fees+=fee;self.fees+=fee
  self.daily[at//DAY]+=gross-fee;self.close_pnl[at//DAY]+=gross-fee
  if fraction<1:
   p.quantity-=quantity;self.stats['partial_closes']+=1
   return
  row=dict(symbol=self.pack['symbols'][s],engine=p.engine,side=p.side,opened=p.opened,closed=at,entry=p.entry,exit=fill,
   net=p.net,net_r=p.net/p.risk if p.risk else 0.,gross=p.gross,fees=p.fees,funding=p.funding,notional=p.entry*p.original_quantity,
   reason=reason,phase=self.phase)
  self.closed.append(row)
  self.provider_daily[at//DAY]+=p.net
  if minimum_qualifying_trade(row['notional'],p.gross):self.qualifying_days.add(at//DAY)
  if self.mode=='INSTANT' and p.net<-.02*INITIAL-1e-8:
   self.warn+=1
   if self.warn>=2:self.failed='INSTANT_SECOND_2PCT_LOSS';self.failure_at=at
  del self.positions[s]

 def flatten(self,i,field,at,reason):
  for s in list(self.positions):self.close(s,float(self.pack['quote'][i,s,field]),at,reason)

 def policy_floor(self):
  if self.mode=='VIP':return 0.
  if self.mode=='PERSONAL':return max(INITIAL*.8,self.peak*.8)
  return INITIAL*(.955 if self.mode=='INSTANT' else .915)

 def observe(self,value,at,*,update_peak=True):
  if update_peak:self.peak=max(self.peak,value)
  self.last_equity=value;self.min_equity=min(self.min_equity,value)
  self.drawdown=max(self.drawdown,(self.peak-value)/self.peak)
  if self.mode=='VIP':
   if value<=0:self.failed='INSOLVENT';self.failure_at=at
   return
  if value<=self.policy_floor()+1e-8:
   self.failed='PERSONAL_PEAK_GUARD' if self.mode=='PERSONAL' else 'INTERNAL_STATIC_GUARD';self.failure_at=at
  if value<=self.day_floor+1e-8:
   self.pause=True;self.stats['daily_guard_observations']+=1
  provider_floor=INITIAL*(.95 if self.mode=='INSTANT' else .9)
  if self.mode!='PERSONAL' and value<=max(provider_floor,self.day_open-INITIAL*(.03 if self.mode=='INSTANT' else .05))+1e-8:
   self.failed='PROVIDER_DRAWDOWN_PROXY';self.failure_at=at

 def risk_rate(self,equity):
  if self.risk is not None:return self.risk
  if self.mode=='VIP':return .01
  if self.mode=='PERSONAL':return .02
  if self.mode=='INSTANT':return .0035
  if self.mode=='FUNDED':return .0025 if equity<INITIAL*.964 else .0055
  base=(.0165,.0145)[self.phase]
  return (.022,.0195)[self.phase] if equity>=INITIAL*1.02 else base

 def enter(self,item,i,at):
  s,side,stop,relative,engine=item
  if s in self.positions or len(self.positions)>=self.slots:self.stats['concurrency_rejected']+=1;return
  prop=self.mode not in ('VIP','PERSONAL')
  if prop and s>1 and any(other>1 for other in self.positions):self.stats['alt_beta_rejected']+=1;return
  if self.mode in ('CFT_EVAL','FUNDED'):
   old=self.last_symbol.get(s)
   if old and old[1]!=side and at-old[0]<DAY:self.stats['cft_opposite_24h_rejected']+=1;return
  if prop and s!=0 and i>0 and side*(self.pack['quote'][i-1,0,3]/self.pack['quote'][i-1,0,0]-1)<-.02:
   self.stats['btc_shock_rejected']+=1;return
  opening=float(self.pack['quote'][i,s,0]);fill=opening*(1+side*self.slip)
  stop=fill-side*stop if relative else stop
  distance=side*(fill-stop)
  if distance<=0 or stop<=0:self.stats['invalid_stop']+=1;return
  stopfill=stop*(1-side*self.slip);loss=side*(fill-stopfill)+FEE*(fill+stopfill)
  equity=self.equity(i);gross=sum(float(self.pack['mark'][i,k,0])*p.quantity for k,p in self.positions.items())
  reserve=sum(max(0.,p.side*(float(self.pack['mark'][i,k,0])-p.stop*(1-p.side*self.slip)))*p.quantity+FEE*p.stop*p.quantity for k,p in self.positions.items())
  risk=equity*self.risk_rate(equity)
  if self.mode!='VIP':risk=min(risk,max(0.,.8*(equity-max(self.policy_floor(),self.day_floor))-reserve))
  cap=min(10*equity,.8*equity*self.leverage) if self.mode!='VIP' else 10*equity
  # Hyro funded/Instant caps: 25% initial margin +2x initial notional.
  # Fixed 5x leverage is a declared conservative sizing assumption, not an
  # observed customer leverage setting. CFT funded keeps its profile proxy.
  if self.mode=='INSTANT':cap=min(2*INITIAL,.25*INITIAL*5)*.9
  quantity=min(risk/loss,max(0.,cap-gross)/fill)
  if quantity<=0 or equity<=0:self.stats['headroom_rejected']+=1;return
  if quantity<risk/loss-1e-9:self.stats['notional_clipped']+=1
  rr,hold=exit_terms(self.config['exit'],engine);fee=FEE*fill*quantity
  p=Position(s,side,engine,at,fill,stop,distance,quantity,quantity,loss*quantity,
   None if rr is None else fill+side*rr*distance,hold,self.config['exit'],-fee,fees=fee,favorable=fill)
  self.positions[s]=p;self.balance-=fee;self.fees+=fee;self.daily[at//DAY]-=fee;self.entry_days.add(at//DAY)
  self.last_symbol[s]=(at,side);self.stats['entries']+=1
  if self.keep_ledger:self.entries.append(dict(at=at,symbol=self.pack['symbols'][s],engine=engine,side=side,quantity=quantity,entry=fill,stop=stop,risk_cash=p.risk))
  self.max_notional=max(self.max_notional,(gross+quantity*fill)/INITIAL)
  self.max_margin=max(self.max_margin,(gross+quantity*fill)/(INITIAL*self.leverage))
  self.max_margin_equity=max(self.max_margin_equity,(gross+quantity*fill)/(equity*self.leverage))

 def objective(self,i,field,at):
  if self.failed or self.mode in ('VIP','PERSONAL'):return
  evaluation=self.mode.endswith('_EVAL')
  target=((.1 if self.mode=='HYRO_EVAL' else .08),.05)[self.phase] if evaluation else (.03 if self.mode=='INSTANT' else .05)
  if self.liquidation(i,field)<INITIAL*(1+target)-1e-8:return
  if self.mode=='HYRO_EVAL':
   cap=.4*INITIAL*target
   credited=sum(min(x,cap) if x>0 else x for x in self.provider_daily.values())
   if credited<INITIAL*target-1e-8 or len(self.qualifying_days)<4:return
  self.flatten(i,field,at,'MODE_OBJECTIVE')
  if self.balance<INITIAL*(1+target)-1e-8:return
  if self.mode=='HYRO_EVAL' and sum(min(x,cap) if x>0 else x for x in self.provider_daily.values())<INITIAL*target-1e-8:return
  if evaluation:
   self.phases.append(dict(phase=self.phase+1,at=at,days=(at-self.phase_start)/DAY,balance=self.balance,qualifying_days=len(self.qualifying_days)))
   if self.phase==1:self.completed=True;return
   self.phase=1;self.balance=INITIAL;self.peak=INITIAL;self.daily.clear();self.provider_daily.clear();self.entry_days.clear();self.qualifying_days.clear()
   self.ready=(at//DAY+1)*DAY;self.phase_start=self.ready;self.day=-1;return
  self.eligible=(len(self.qualifying_days)>=3 or bool(self.cycles)) if self.mode=='INSTANT' else (len(self.entry_days)>=15 or at-self.cycle_start>=30*DAY)
  self.cycles.append(dict(at=at,days=(at-self.cycle_start)/DAY,net=self.balance-INITIAL,qualified_days=len(self.qualifying_days),
    provider_numeric_conditions=self.eligible,actual_payout_approved=False))
  self.completed=True
  review_at=at if self.eligible else self.cycle_start+30*DAY if self.mode=='FUNDED' else self.end
  if self.repeat and review_at<self.end:
   debit=self.balance-INITIAL;self.cashflows.append(dict(at=review_at,amount=debit,hypothetical_approval=True))
   self.balance=INITIAL;self.peak=max(INITIAL,self.peak-debit);self.day=-1;self.ready=(at//DAY+1)*DAY
   self.ready=max(self.ready,(review_at//DAY+1)*DAY)
   self.cycle_start=self.ready;self.entry_days.clear();self.completed=False

 def step(self,i):
  clock=self.pack['clock'];at=int(clock[i]);q=self.pack['quote'][i];m=self.pack['mark'][i]
  if at//DAY!=self.day:
   self.day=at//DAY;self.pause=False
   # HYRO uses beginning-of-day equity. CFT's 00:05 balance is an explicit
   # hourly timing approximation here, qualified at minute resolution later.
   self.day_open=self.equity(i) if self.mode in ('HYRO_EVAL','INSTANT') else self.balance
   limit=.06 if self.mode=='PERSONAL' else .025 if self.mode=='INSTANT' else .038
   self.day_floor=self.day_open-INITIAL*limit
  for s,p in list(self.positions.items()):
   rate=float(self.pack['funding'][i,s])
   if rate:
    value=-p.side*rate*float(m[s,0])*p.quantity;self.balance+=value;p.net+=value;p.funding+=value;self.funding+=value;self.daily[at//DAY]+=value;self.stats['funding_events']+=1
   opening=float(q[s,0])
   if p.side*(opening-p.stop)<=0:self.close(s,opening,at,'GAP_STOP');continue
   if at-p.opened>=p.hold*H:self.close(s,opening,at,'MAXIMUM_HOLD');continue
   if p.target is not None and p.side*(opening-p.target)>=0:self.hit_target(s,p.target,at)
  self.observe(self.equity(i),at)
  if self.failed:self.flatten(i,0,at,'RISK_LOCK');return
  self.objective(i,0,at)
  if self.completed:return
  if self.pause:self.flatten(i,0,at,'DAILY_GUARD')
  elif at>=self.ready:
   for item in self.offers.get(i,()):self.enter(item,i,at)
  # A pessimistic simultaneous mark excursion, bounded by executable stops.
  adverse=self.balance
  for s,p in self.positions.items():
   extreme=float(m[s,2 if p.side>0 else 1]);touch=p.side*(float(q[s,2 if p.side>0 else 1])-p.stop)<=0
   if touch:extreme=p.side*max(p.side*extreme,p.side*p.stop*(1-p.side*self.slip))
   adverse+=p.side*(extreme-p.entry)*p.quantity
  self.observe(adverse,at+H,update_peak=False)
  # Settle brackets even if the conservative equity bound locked the account;
  # leaving open positions/trades unreported would inflate statistics.
  for s,p in list(self.positions.items()):
   extreme=float(q[s,2 if p.side>0 else 1]);favorable=float(q[s,1 if p.side>0 else 2])
   if p.side*(extreme-p.stop)<=0:self.close(s,p.stop,at+H,'PROTECTED_STOP' if p.protected else 'STOP_FIRST');continue
   if p.target is not None and p.side*(favorable-p.target)>=0:
    was_partial=p.partial
    self.hit_target(s,p.target,at+H)
    if s not in self.positions:continue
    if not was_partial and self.positions[s].partial and p.side*(extreme-self.positions[s].stop)<=0:
     # The high/low order is unknown. If TP1 and the newly protected stop
     # both fit this bar, choose the adverse post-TP1 return to the stop.
     self.close(s,self.positions[s].stop,at+H,'TP1_THEN_PROTECTED_OHLC');continue
   p=self.positions[s];p.favorable=p.side*max(p.side*p.favorable,p.side*favorable)
   if p.policy=='TRAIL_2ATR_120H' and p.side*(p.favorable-p.entry)>=1.5*p.distance:
    p.protected=True;candidate=p.favorable-p.side*2*float(self.pack['atr'][i,s])
    if p.side*(candidate-p.stop)>0:p.stop=candidate
   if p.policy=='CELL47_NATIVE' and p.engine=='C2_DONCHIAN' and p.protected:
    candidate=p.favorable-p.side*2.2*float(self.pack['h4atr'][i,s])
    if p.side*(candidate-p.stop)>0:p.stop=candidate
  if self.failed:self.flatten(i,3,at+H,'RISK_LOCK')
  elif self.pause:self.flatten(i,3,at+H,'DAILY_GUARD')
  self.observe(self.equity(i,3),at+H)
  self.objective(i,3,at+H)
  if (at+H)%DAY==0:
   self.equity_path.append((at+H,self.equity(i,3)))
   if self.doubled_at is None and self.last_equity>=2*INITIAL:self.doubled_at=at+H

 def hit_target(self,s,price,at):
  p=self.positions[s]
  partial=(p.policy=='HALF_1R_RUN_3R_96H' or p.policy=='CELL47_NATIVE' and p.engine=='C2_DONCHIAN') and not p.partial
  if partial:
   self.close(s,price,at,'TP1_HALF',.5);p=self.positions[s];p.partial=True;p.protected=True;p.stop=p.entry
   p.target=p.entry+p.side*3*p.distance if p.policy=='HALF_1R_RUN_3R_96H' else None
   return
  self.close(s,price,at,'TARGET')

 def run(self):
  first=int(self.pack['clock'][0]);a=(self.start-first)//H;b=(self.end-first)//H
  last=a-1
  for i in range(a,b):
   last=i;at=int(self.pack['clock'][i])
   if not self.positions and (not self.offers.get(i) or at<self.ready):
    # No position, funding liability or entry candidate exists. The only
    # observable change is the reporting clock; next entry resets its day.
    if (at+H)%DAY==0:self.equity_path.append((at+H,self.balance))
    continue
   self.step(i)
   if self.failed or self.completed:break
  # Research end liquidation is charged. It is not a proposed runtime exit.
  open_at_end=len(self.positions)
  if last>=a and self.positions:self.flatten(last,3,int(self.pack['clock'][last])+H,'END_MARK_TO_MARKET')
  self.last_equity=self.balance
  values=[x['net_r'] for x in self.closed];wins=sum(x for x in values if x>0);losses=-sum(x for x in values if x<0)
  month_path={};previous=INITIAL
  for at,value in self.equity_path:
   # Midnight belongs to the day that just ended for return attribution.
   month=datetime.fromtimestamp(at-1,timezone.utc).strftime('%Y-%m');month_path[month]=value
  months=[]
  for month,value in month_path.items():
   months.append(dict(month=month,return_pct=(value/previous-1)*100));previous=value
  duration=(self.end-self.start)/DAY
  equity_returns=[value for _,value in self.equity_path]
  windows=[(equity_returns[j+89]/(equity_returns[j-1] if j else INITIAL)-1)*100 for j in range(max(0,len(equity_returns)-89))]
  return dict(mode=self.mode,cost=self.cost,start=self.start,end=self.end,return_pct=(self.balance/INITIAL-1)*100,
   return_including_hypothetical_cycles_pct=(self.balance+sum(x['amount'] for x in self.cashflows)-INITIAL)/INITIAL*100,
   entries=self.stats['entries'],closed=len(values),trades_per_calendar_day=len(values)/duration,win_rate_pct=100*sum(x>0 for x in values)/len(values) if values else 0,
   net_profit_factor=wins/losses if losses else None,net_r=sum(values),drawdown_pct=100*self.drawdown,
   min_equity=self.min_equity,max_notional_initial_multiple=self.max_notional,max_margin_initial_pct=100*self.max_margin,max_margin_equity_pct=100*self.max_margin_equity,assumed_leverage=self.leverage,
   failure=self.failed,failure_at=self.failure_at,completed=self.completed or bool(self.cycles),
   days_to_complete=(self.phases[-1]['at']-self.start)/DAY if len(self.phases)==2 else (self.cycles[0]['at']-self.start)/DAY if self.cycles else None,
   phases=self.phases,cycles=self.cycles,provider_numeric_conditions=self.eligible,actual_payout_approved=False,
   funding=self.funding,fees=self.fees,months=months,monthly_30pct_count=sum(x['return_pct']>=30 for x in months),
   rolling_90d_windows=len(windows),rolling_90d_doubled_count=sum(x>=100 for x in windows),
   rolling_90d_median_pct=median(windows) if windows else None,doubled_days=(self.doubled_at-self.start)/DAY if self.doubled_at else None,
   open_at_end_marked_closed=open_at_end,stats=dict(self.stats),
   **({'trades':self.closed,'entry_ledger':self.entries,'daily_equity':self.equity_path,'hypothetical_withdrawals':self.cashflows} if self.keep_ledger else {}))

def summarize_cohorts(rows):
 times=[x['days_to_complete'] for x in rows if x['days_to_complete'] is not None]
 return dict(starts=len(rows),completed=len(times),complete_rate_pct=100*len(times)/len(rows) if rows else 0,
  by_day={str(d):sum(t<=d for t in times) for d in (30,60,90,180)},
  passing_median_days=median(times) if times else None,failures=dict(Counter(x['failure'] for x in rows if x['failure'])),
  censored=sum(x['days_to_complete'] is None and not x['failure'] for x in rows),
  worst_drawdown_pct=max((x['drawdown_pct'] for x in rows),default=0),
  numeric_conditions_at_target=sum(x.get('provider_numeric_conditions',False) for x in rows),
  mean_trades_per_day=sum(x['trades_per_calendar_day'] for x in rows)/len(rows) if rows else 0)
