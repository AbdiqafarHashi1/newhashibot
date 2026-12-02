"""Causal two-leg fixed-notional rejection screen, not account profitability."""
import gzip,hashlib,json,math
from collections import Counter
from pathlib import Path
import numpy as np
from commercial_c_screen import ROOT,OUT,load

def model(x,y):
 x=np.asarray(x,dtype=float);y=np.asarray(y,dtype=float)
 if len(x)!=672 or len(y)!=672 or not np.isfinite(x).all() or not np.isfinite(y).all():return None
 xc=x-x.mean();var=float(xc@xc)
 if var<=0:return None
 beta=float(xc@(y-y.mean())/var);alpha=float(y.mean()-beta*x.mean());residual=y-alpha-beta*x
 std=float(residual.std());corr=float(np.corrcoef(x,y)[0,1])
 lag=residual[:-1];delta=np.diff(residual);den=float(lag@lag)
 slope=float(lag@delta/den) if den else 0
 if not (.25<=beta<=3 and corr>=.8 and -.2<=slope<=-.002 and std>0):return None
 return dict(alpha=alpha,beta=beta,std=std,slope=slope,corr=corr)

def pair(scope,left,right,stress):
 data,_,_=load(scope);a={r['t']:r for r in data['prices'][left]['rows']};b={r['t']:r for r in data['prices'][right]['rows']};times=sorted(set(a)&set(b));receipts=[];rejects=Counter();position=None;slip=.001 if stress else .0003
 funding={sym:{int(f['fundingTime']):f for f in data['funding'][sym]} for sym in (left,right)}
 def finish(at,px,py,reason):
  nonlocal position
  p=position;ex1=py*(1-p['sign']*slip);ex2=px*(1+p['sign']*slip)
  gross=p['sign']*(ex1-p['entry_y'])*p['qy']-p['sign']*(ex2-p['entry_x'])*p['qx']
  fee=p['entry_fee']+(ex1*p['qy']+ex2*p['qx'])*.0005
  receipts.append(dict(opened=p['opened'],closed=at,sign=p['sign'],beta=p['beta'],gross=gross,fees=fee,funding=p['funding'],net=gross-fee-p['funding'],hold_minutes=(at-p['opened'])/60000,reason=reason,first_leg_notional=100,hedge_notional=100*p['beta']));position=None
 for i,t in enumerate(times):
  if i<672:continue
  if position:
   p=position;end=t+900000
   # Funding at this bar's OPEN applies to an already-open basket, never before entry.
   for sym,sgn,qty in [(left,p['sign'],p['qy']),(right,-p['sign'],p['qx'])]:
    f=funding[sym].get(t)
    if f and p['opened']<t:p['funding']+=sgn*qty*float(f.get('markPrice') or (a[t]['o'] if sym==left else b[t]['o']))*float(f['fundingRate'])
   z=(math.log(a[t]['c'])-p['alpha']-p['beta']*math.log(b[t]['c']))/p['std']
   target=p['sign']*z>=-.5;stop=p['sign']*z<=-4;timeout=end-p['opened']>=86400000
   if target or stop or timeout:finish(end,b[t]['c'],a[t]['c'],'TARGET' if target else 'STOP' if stop else 'TIMEOUT')
   continue
  if times[i]-times[i-672]!=672*900000:rejects['GAPPED_HISTORY']+=1;continue
  # Current bar close is the signal observation; next bar opens are the execution.
  if i+1>=len(times) or times[i+1]!=t+900000:continue
  prior=times[i-672:i];m=model([math.log(b[s]['c']) for s in prior],[math.log(a[s]['c']) for s in prior])
  if not m:rejects['RELATIONSHIP_NOT_STATIONARY_ENOUGH']+=1;continue
  z=(math.log(a[t]['c'])-m['alpha']-m['beta']*math.log(b[t]['c']))/m['std']
  if not 2.5<=abs(z)<4:rejects['NO_EXECUTABLE_DEVIATION']+=1;continue
  projected=(abs(z)-.5)*m['std']*100;cost=100*(1+m['beta'])*2*(.0005+slip)
  if projected<=3*cost:rejects['TWO_LEG_COST_HURDLE']+=1;continue
  next_t=times[i+1];sign=-1 if z>0 else 1;ey=a[next_t]['o']*(1+sign*slip);ex=b[next_t]['o']*(1-sign*slip)
  entry_z=(math.log(ey)-m['alpha']-m['beta']*math.log(ex))/m['std']
  if abs(entry_z)>=4 or sign*entry_z>=-.5:rejects['ENTRY_GAP_INVALIDATES']+=1;continue
  position=dict(**m,sign=sign,opened=next_t,entry_y=ey,entry_x=ex,qy=100/ey,qx=100*m['beta']/ex,entry_fee=100*(1+m['beta'])*.0005,funding=0.)
 if position:finish(data['end'],b[times[-1]]['c'],a[times[-1]]['c'],'TERMINAL')
 wins=sum(r['net'] for r in receipts if r['net']>0);losses=-sum(r['net'] for r in receipts if r['net']<0)
 return dict(scope=scope,pair=[left,right],stress=stress,baskets=len(receipts),net_fixed_notional_money=math.fsum(r['net'] for r in receipts),gross_money=math.fsum(r['gross'] for r in receipts),profit_factor=wins/losses if losses else None,win_pct=100*sum(r['net']>0 for r in receipts)/len(receipts) if receipts else None,rejections=dict(rejects),receipts=receipts)

def main():
 protocol=json.loads((OUT/'pair-protocol.json').read_text());cases=[pair(scope,a,b,stress) for scope in ('HISTORY','NOVEMBER') for a,b in protocol['pairs'] for stress in (False,True)]
 payload=dict(protocol=protocol,script_sha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),cases=cases)
 (OUT/'pair-receipts.json.gz').write_bytes(gzip.compress(json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0))
 for c in cases:c.pop('receipts');print(c['scope'],c['pair'],c['stress'],c['baskets'],c['net_fixed_notional_money'],c['profit_factor'])
 (OUT/'pair-summary.json').write_text(json.dumps(payload,indent=2,allow_nan=False)+'\n')

if __name__=='__main__':main()
