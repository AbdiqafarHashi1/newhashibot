"""Fixed-universe stressed Aggressive comparison with the existing account ledger."""
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
from statistics import mean

from crypto_prop_idea import atr, Account, H, Q, D
from crypto_prop_iteration4 import hourly_bars
from crypto_prop_iteration6 import generate as eg
from crypto_prop_native_policy import NativeTargetAccount
from commercial_d import load, month, PRIMARY
from personal_crypto_lineup import source_offers

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT/'docs/research/personal-crypto-aggressive-20261207'
SYMBOLS = ('BTCUSDT','ETHUSDT','SOLUSDT')
MOMENTUM, REVERSAL = 'AM_HOURLY_EXPANSION', 'AM_FAILED_OPENING_IMPULSE'
LIMITS = dict(daily_loss_pct=6, peak_loss_pct=20, correlated_open_risk_pct=4.5, entry_margin_pct=30, max_positions=3)


def setup(symbol, name, at, side, entry, stop, target, hours):
    return dict(symbol=symbol, strategy_id=name, at=at, side=side, reference=entry, stop=stop,
                target=target, tp1=target, partial_fraction=0, maximum_hold_ms=hours*H)


def candidates(symbol, hours, quarters, start, end):
    volatility = atr(hours, 14)
    daily_opening = defaultdict(list)
    xv = atr(quarters, 14)
    for i, bar in enumerate(hours[20:],20):
        at = bar['t']+H
        prev = hours[i-8:i]
        upper, lower = max(r['h'] for r in prev), min(r['l'] for r in prev)
        v = volatility[i-1]
        if not (start <= at < end and 7*H <= at%D < 12*H and v and
                lower <= prev[-1]['c'] <= upper and bar['v'] >= 1.6*mean(b['v'] for b in hours[i-20:i])):
            continue
        side = 1 if bar['c'] > upper else -1 if bar['c'] < lower else 0
        if side and side*(bar['c']-bar['o']) >= .7*v:
            yield setup(symbol,MOMENTUM,at,side,bar['c'],bar['c']-side*1.25*v,bar['c']+side*3.75*v,16)
    for i, bar in enumerate(quarters):
        day = bar['t']//D
        if bar['t']%D < 4*H:
            daily_opening[day].append(bar)
            continue
        at = bar['t']+Q
        opening = daily_opening[day]
        if not (start <= at < end and 4*H+Q <= at%D <= 10*H and len(opening)==16 and i>=20 and xv[i-1] and
                bar['v'] > 1.8*mean(b['v'] for b in quarters[i-20:i])):
            continue
        upper, lower = max(r['h'] for r in opening), min(r['l'] for r in opening)
        side = 1 if bar['l'] < lower < bar['c'] < upper else -1 if bar['h'] > upper > bar['c'] > lower else 0
        if not side or side*(bar['c']-bar['o']) < .55*(bar['h']-bar['l']):
            continue
        stop=(bar['l'] if side==1 else bar['h'])-side*.25*xv[i-1]
        risk=side*(bar['c']-stop)
        reward=min(2*risk,side*((lower+upper)/2-bar['c']))
        if risk>0 and reward>=1.5*risk:
            yield setup(symbol,REVERSAL,at,side,bar['c'],stop,bar['c']+side*reward,8)


class PersonalAccount(NativeTargetAccount):
    def __init__(self, ids, data, trail, nominal, leverage, slots):
        super().__init__('aggressive','PHASE_1',True,data,trail,ids)
        self.initial=self.balance=self.peak=self.day_equity=5000
        self.leverage=leverage
        self.limits={**LIMITS,"max_positions":slots}
        self.nominal=nominal

    def enter(self, at, opens, moves, marks):
        for s in moves:
            if s['strategy_id'] not in self.ids:
                continue
            self.risk=self.nominal*(.5 if self.positions else 1)
            prepared=self.prepare_entry(s,opens,at) if 'reward_r' in s else s
            if prepared is not None:
                Account.step(self,at,{},opens,[prepared],{},marks)


def run_scope(scope):
    data, saved, digest=load(scope)
    start,end=data['start'],data['end']
    swings=source_offers(data,saved)['selected']['swings']
    primary=[s for s in swings if s['strategy_id']==PRIMARY]
    trail={}
    entries=defaultdict(list)
    for symbol in SYMBOLS:
        fs=data['frames'][symbol]
        port,trail[symbol],_=eg(symbol,data)
        quarters=fs['15m']
        for offer in [*port,*candidates(symbol,hourly_bars(symbol,fs),quarters,start,end)]:
            entries[offer['strategy_id']].append(offer)
    E,G='E_CAPITULATION','G_SUPERTREND'
    cohorts={'PRIMARY':primary,'SWINGS':swings,'E':entries[E],'G':entries[G],'EG':entries[E]+entries[G],
             'AM_MOMENTUM':entries[MOMENTUM],'AM_REVERSAL':entries[REVERSAL],
             'SWINGS_MOMENTUM':swings+entries[MOMENTUM],'SWINGS_REVERSAL':swings+entries[REVERSAL]}
    accounts={(n,r,l,p):PersonalAccount({s['strategy_id'] for s in obs},data,trail,r,l,p)
              for n,obs in cohorts.items() for r,l,p in ((1,10,3),(2,5,3),(2,10,3),(1,10,1),(2,5,1),(2,10,1))}
    due=defaultdict(list)
    for s in [*swings,*[s for group in entries.values() for s in group]]:
        due[s['at']].append(s)
    memberships={n:{(s['strategy_id'],s['symbol'],s['at'],s['side']) for s in obs} for n,obs in cohorts.items()}
    opens,closes,funding=defaultdict(dict),defaultdict(dict),defaultdict(lambda:defaultdict(list))
    for symbol in SYMBOLS:
        for bar in data['frames'][symbol]['15m']:
            if start<=bar['t']<end:
                opens[bar['t']][symbol]=bar
                closes[bar['t']+Q][symbol]=bar
        for f in data['funding'][symbol]:
            funding[int(f['fundingTime'])][symbol].append(f)
    snapshots=defaultdict(dict)
    marks={}
    current=month(start)
    for at in sorted(set(opens)|set(closes)|set(funding)):
        if not start<=at<=end:
            continue
        marks.update({symbol:b['c'] for symbol,b in closes[at].items()})
        for key,a in accounts.items():
            Account.step(a,at,closes[at],{},[],funding[at],marks)
            if month(at)!=current:
                snapshots[key][current]=a.equity(marks)
        current=month(at)
        if at==end:
            break
        marks.update({symbol:b['o'] for symbol,b in opens[at].items()})
        ordered=sorted(due[at],key=lambda s:(s['strategy_id'],s['symbol']))
        for key,a in accounts.items():
            selected=[s for s in ordered if (s['strategy_id'],s['symbol'],s['at'],s['side']) in memberships[key[0]]]
            if selected:
                a.enter(at,opens[at],selected,marks)
    result={}
    for key,a in accounts.items():
        report=a.finish(marks)
        snapshots[key][month(end-1)]=a.balance
        prev=a.initial
        monthly={}
        for m,v in sorted(snapshots[key].items()):
            monthly[m]=round(100*(v/prev-1),4)
            prev=v
        result[':'.join(map(str,key))]={
          'entries':a.sequence,'natural_closed':report['closed_decisions']-report['open_before_terminal_close'],
          'longs':sum(1 for f in {x['position_id']:x for x in a.fills}.values() if f['side']==1),
          'active_days':len({d['opened']//D for d in a.decisions}), 'profit_factor':report['profit_factor'],
          'net_pct':report['return_pct'],'max_dd_pct':report['close_sampled_drawdown_pct'],
          'months':monthly,'peak_lock':a.total_lock,'exits':dict(a.events),
        }
    return {'input_sha256':digest,'cases':result,'raw_entry_count':{n:len(o) for n,o in cohorts.items()}}


if __name__=='__main__':
    result={'scopes':{scope:run_scope(scope) for scope in ('HISTORY','NOVEMBER')},
            'protocol_sha256':sha256((OUT/'PROTOCOL.md').read_bytes()).hexdigest(),
            'script_sha256':sha256(Path(__file__).read_bytes()).hexdigest()}
    (OUT/'receipt.json').write_text(json.dumps(result,indent=2,allow_nan=False)+'\n')
