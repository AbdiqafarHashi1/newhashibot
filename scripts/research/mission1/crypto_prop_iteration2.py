"""Causal C/D research replay using the unchanged Crypto Prop risk wrapper."""
from bisect import bisect_right
from collections import Counter
from math import ceil, floor
from statistics import mean
import hashlib
import json
from pathlib import Path

from crypto_prop_idea import CAPITAL, IdeaAccount, D as DAY, H, Q, atr, ema, offer, run
from commercial_d import load
from prepare_crypto_validation import aggregate

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT/'docs/research/crypto-prop-iteration2-20261205'
C, D = 'HTF_SWEEP_PASSIVE', 'ATR_COMPRESSION_CONFIRMED'
LINEUPS = {'C':(C,), 'D':(D,), 'CD':(C,D)}


def tick_price(value, tick, side):
    return (floor(value/tick+1e-9) if side==1 else ceil(value/tick-1e-9))*tick


def passive_touch(rows, signal_at, side, limit):
    """Three observed bars. A strict trade-through is still only a fill proxy."""
    expiry = min(signal_at+3*Q, signal_at//DAY*DAY+21*H)
    for at in range(signal_at,expiry,Q):
        bar=rows.get(at)
        if bar is None:
            return 'C_GAP_CANCEL',None
        if at==signal_at and side*(bar['o']-limit)<=0:
            return 'C_POST_ONLY_CANCEL',None
        if (side==1 and bar['l']<limit) or (side==-1 and bar['h']>limit):
            return 'C_STRICT_TRADE_THROUGH',bar
    return 'C_EXPIRED',None


def displacement(previous, current, side, volatility):
    engulf = (side*(previous['c']-previous['o'])<0 and
              side*(current['o']-previous['c'])<=0 and side*(current['c']-previous['o'])>0)
    directional_body = side*(current['c']-current['o'])
    extension = side*(current['c']-previous['c'])
    return directional_body>0 and (engulf or (directional_body>=.75*volatility and extension>0))


def sweep_retest(symbol, quarters, higher, tick, start, end):
    hours=aggregate(quarters,'15m','1h')
    qt={q['t']:q for q in quarters}
    hc,fc = [b['t']+H for b in hours],[b['t']+4*H for b in higher]
    h_ema=ema([b['c'] for b in hours],50)
    f_fast,f_slow=ema([b['c'] for b in higher],21),ema([b['c'] for b in higher],50)
    a=atr(quarters,14)
    events,funnel=[],Counter()
    next_available=start

    for i in range(49,len(quarters)):
        bar, sweep=quarters[i],quarters[i-1]
        at=bar['t']+Q
        if not start<=at<end or at>=at//DAY*DAY+21*H:
            continue
        h,f=bisect_right(hc,at)-1,bisect_right(fc,at)-1
        if h<49 or f<49 or at-hc[h]>=H or at-fc[f]>=4*H:
            continue
        ref=quarters[i-49:i-1]
        if bar['t']-ref[0]['t']!=49*Q or a[i-1] is None:
            continue
        hi,lo=max(b['h'] for b in ref),min(b['l'] for b in ref)
        buy=(hours[h]['c']>h_ema[h] and f_fast[f]>f_slow[f] and
             sweep['l']<lo<bar['c'] and displacement(sweep,bar,1,a[i-1]))
        sell=(hours[h]['c']<h_ema[h] and f_fast[f]<f_slow[f] and
              sweep['h']>hi>bar['c'] and displacement(sweep,bar,-1,a[i-1]))
        if buy==sell:
            continue
        funnel['C_RAW_SETUPS']+=1
        if at<next_available:
            funnel['C_OLDER_ORDER_PENDING']+=1
            continue
        side=1 if buy else -1
        limit=tick_price((bar['h']+bar['l'])/2,tick,side)
        stop=(sweep['l'] if buy else sweep['h'])-side*.15*a[i-1]
        if side*(limit-stop)<=0:
            funnel['C_INVALID_BRACKET']+=1
            continue
        status,fill=passive_touch(qt,at,side,limit)
        funnel[status]+=1
        if fill is None:
            if status=='C_EXPIRED':
                next_available=min(at+3*Q,at//DAY*DAY+21*H)
            continue
        done=fill['t']+Q
        next_available=done
        if done>=end or done>=at//DAY*DAY+21*H:
            funnel['C_FILL_AT_CUTOFF']+=1
            continue
        s=offer(symbol,C,done,side,limit,stop,limit+3*(limit-stop))
        if s is None:
            funnel['C_INVALID_BRACKET']+=1
            continue
        s.update(tp1=limit+1.5*(limit-stop), partial_fraction=.65,
                 maximum_hold_ms=at//DAY*DAY+21*H-done, passive=True,
                 fill_bar=fill, order_submitted_at=at)
        events.append(s)
    return events,funnel


def confirmation_breakout(symbol,higher,start,end):
    a=atr(higher,14)
    offers,funnel,trail=[],Counter(),{}
    if any(b['t']-a_['t']!=4*H for a_,b in zip(higher,higher[1:])):
        raise ValueError(f'Gapped H4 input: {symbol}')
    for i,b in enumerate(higher):
        if a[i] is not None:
            trail[b['t']+4*H]=(b['h'],b['l'],a[i])
        if not 114<=i<len(higher)-1:
            continue
        next_bar=higher[i+1]
        at=next_bar['t']+4*H
        if not start<=at<end:
            continue
        preceding_a=a[i-101:i-1]
        if len(preceding_a)!=100 or any(v is None for v in preceding_a):
            continue
        if a[i-1]>sorted(preceding_a)[19] or b['v']<=1.5*mean(x['v'] for x in higher[i-20:i]):
            continue
        previous=higher[i-10:i]
        hi,lo=max(x['h'] for x in previous),min(x['l'] for x in previous)
        side=1 if b['c']>hi else -1 if b['c']<lo else 0
        if side==0:
            continue
        level=hi if side==1 else lo
        funnel['D_RAW_BREAKOUTS']+=1
        if side*(next_bar['c']-level)<=0:
            funnel['D_NEXT_CLOSE_FAILED']+=1
            continue
        reference=next_bar['c']
        stop=reference-side*1.5*a[i+1]
        s=offer(symbol,D,at,side,reference,stop,reference+1.8*(reference-stop))
        if s is None:
            funnel['D_INVALID_BRACKET']+=1
            continue
        s.update(partial_fraction=.60,breakout_level=level,confirmed_atr=a[i+1])
        offers.append(s)
        funnel['D_NEXT_CLOSE_CONFIRMED']+=1
    return offers,trail,funnel


def generate(symbol,data):
    frames=data['frames'][symbol]
    start,end=data['start'],data['end']
    d,trail,funnel=confirmation_breakout(symbol,frames['4h'],start,end)
    c=[]
    if symbol!='SOLUSDT':
        tick=next(float(f['tickSize']) for f in data['specs'][symbol]['filters'] if f['filterType']=='PRICE_FILTER')
        c,observations=sweep_retest(symbol,frames['15m'],frames['4h'],tick,start,end)
        funnel.update(observations)
    return [*c,*d],trail,funnel


class Iteration2Account(IdeaAccount):
    def runner_multiple(self,strategy):
        return 2.0 if strategy==D else super().runner_multiple(strategy)

    def entry_price(self,signal,opening,slip):
        if signal.get('passive'):
            return signal['reference']
        return super().entry_price(signal,opening,slip)

    def prepare_entry(self,signal,opening,at):
        if signal['strategy_id']!=D or signal['symbol'] not in opening:
            return signal
        side=signal['side']
        _,slip=self.entry_costs(signal)
        entry=self.entry_price(signal,opening[signal['symbol']]['o'],slip)
        stop=entry-side*1.5*signal['confirmed_atr']
        target=entry+1.8*(entry-stop)
        return dict(signal,stop=stop,target=target,tp1=target)

    def after_entry(self,signal,at,marks):
        bar=signal.get('fill_bar')
        if bar is None:
            return
        symbol=signal['symbol']
        p=self.positions[symbol]
        side=p['side']
        if side*((bar['l'] if side==1 else bar['h'])-p['stop'])<=0:
            exit_at=min(bar['o'],p['stop']) if side==1 else max(bar['o'],p['stop'])
            self.exit(symbol,exit_at,at,'PASSIVE_FILL_BAR_STOP_FIRST')
            equity=self.mark(marks)
            daily_loss=100*(self.day_equity-equity)/self.day_equity
            total_loss=100*(CAPITAL-equity)/CAPITAL
            self.max_daily=max(self.max_daily,daily_loss)
            self.max_static=max(self.max_static,total_loss)
            self.hard_daily+=daily_loss>=5
            self.hard_static+=total_loss>=10
            if total_loss>=6:
                self.static_locked=True
                self.flatten(marks,at,'STATIC_CAPITAL_LOCK')
            elif daily_loss>=2:
                self.daily_lock=True
                self.flatten(marks,at,'INTERNAL_DAILY_LOCK')


def main():
    control=json.loads((ROOT/'docs/research/crypto-prop-idea-20261205/receipt.json').read_bytes())
    results={}
    for scope in ('HISTORY','NOVEMBER'):
        data,_,digest=load(scope)
        index=control['scopes'][scope]
        if digest!=index['input_sha256'] or (data['start'],data['end'])!=(index['start'],index['end_exclusive']):
            raise ValueError('Iteration 1 input changed')
        result=run(data,generate,LINEUPS,Iteration2Account,(True,))
        results[scope]={'start':data['start'],'end_exclusive':data['end'],'input_sha256':digest,**result}
    (OUT/'receipt.json').write_text(json.dumps({
        'schema':'crypto-prop-iteration2/v1',
        'engine_sha256':{str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest()
                         for p in (Path(__file__).resolve(),Path(__file__).resolve().with_name('crypto_prop_idea.py'),
                                  ROOT/'scripts/research/gold-turbo/crypto_personal_screen.py')},
        'protocol_sha256':hashlib.sha256((OUT/'PROTOCOL.md').read_bytes()).hexdigest(),'scopes':results,
    },indent=2,allow_nan=False)+'\n')


if __name__=='__main__':
    main()
