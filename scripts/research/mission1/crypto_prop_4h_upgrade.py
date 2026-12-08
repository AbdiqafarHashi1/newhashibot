"""Same-tape 4H Crypto Prop upgrade and isolated E/G rule diagnostics."""
from bisect import bisect_right
from collections import Counter,defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path
from statistics import mean

from crypto_prop_2step_campaign import Campaign,END,START,Tape,summary
from crypto_prop_2step_data import HOUR,MONTHS,SYMBOLS,epoch,load_campaign
from crypto_prop_2step_signals import DAY,DONCHIAN,FVG,Signal,aggregate,four_hour
from crypto_prop_idea import atr,ema
from crypto_prop_iteration4 import adx,supertrend
from crypto_prop_iteration6 import MacroTrend,ema_cross_counts

ROOT=Path(__file__).resolve().parents[3]/'docs/research'
OUT=ROOT/'crypto-prop-4h-upgrade-20261207'
PRIOR=ROOT/'crypto-prop-2step-campaign-20261207/receipt.json.gz'
EG=ROOT/'crypto-prop-native-bracket-20261205/receipt.json'
MOMENTUM='C4_EMA21_PULLBACK'
ENGINE_ORDER=(FVG,DONCHIAN,MOMENTUM)


def momentum_pullbacks(symbol,hourly,start,end):
    bars=aggregate(hourly,4)
    daily=aggregate(hourly,24)
    clock=[b['t']+DAY for b in daily]
    daily_ema=ema([b['c'] for b in daily],50)
    close=[b['c'] for b in bars]
    fast,slow=ema(close,21),ema(close,50)
    vol,strength=atr(bars,14),adx(bars,14)
    for i in range(49,len(bars)):
        b,prev=bars[i],bars[i-1]
        at=b['t']+4*HOUR
        if not start<=at<end or not vol[i] or strength[i] is None or strength[i]<=22:
            continue
        j=bisect_right(clock,at)-1
        if j<49 or b['v']<=1.2*mean(row['v'] for row in bars[i-20:i]):
            continue
        for side,extreme,opposite in ((1,'l','h'),(-1,'h','l')):
            if (side*(daily[j]['c']-daily_ema[j])>0 and side*(fast[i]-slow[i])>0
                    and side*slow[i-1]<side*prev[extreme]<=side*fast[i-1]
                    and side*(b['c']-fast[i])>0 and side*(b['c']-prev[opposite])>0):
                swing=side*min(side*row[extreme] for row in bars[i-2:i+1])
                yield at,Signal(symbol,MOMENTUM,side,swing-side*.75*vol[i])


def four_hour_lineup(trade,start,end):
    output=defaultdict(list)
    trail={}
    for s in SYMBOLS:
        hourly=list(trade[s].values())
        prior,trail[s]=four_hour(s,hourly)
        for at,orders in prior.items():
            if start<=at<end:
                output[at].extend(orders)
        for at,signal in momentum_pullbacks(s,hourly,start,end):
            output[at].append(signal)
    for orders in output.values():
        orders.sort(key=lambda x:(ENGINE_ORDER.index(x.engine),SYMBOLS.index(x.symbol),-x.side))
    return output,trail


class UpgradeCampaign(Campaign):
    risk={'PHASE_1':.0115,'PHASE_2':.009,'FUNDED':.0055}
    daily_breaker=.022
    funded_profit=.045

    def enter(self,signal,quotes,marks):
        if signal.engine not in ENGINE_ORDER:
            self.counters['unapproved_engine']+=1
            return
        super().enter(signal,quotes,marks)

    def runner_policy(self,engine):
        return (1.35,2.0) if engine==MOMENTUM else super().runner_policy(engine)


class GStopOverlay(UpgradeCampaign):
    """Apply the saved G ratchet only to the two uncapped runner strategies."""

    def __init__(self,*args,stop_overlay):
        super().__init__(*args)
        self.stop_overlay=stop_overlay

    def interval_exits(self,quotes,when):
        super().interval_exits(quotes,when)
        for symbol,p in self.positions.items():
            trend=self.stop_overlay[symbol].get(when)
            if trend and p.signal.engine in (DONCHIAN,MOMENTUM):
                direction,line=trend
                if direction==p.signal.side and direction*(line-p.stop)>0:
                    p.stop=line
                    self.counters['g_overlay_updates']+=1


def eg_diagnostics(tape,offers,trail):
    start,end=epoch('2025-05-01'),epoch('2025-08-01')
    months=[epoch('2025-05-01'),epoch('2025-06-01'),epoch('2025-07-01'),end]
    macro,crossings,stops={},{},{}
    for s in SYMBOLS:
        rows=list(tape.trade[s].values())
        macro[s]=MacroTrend([dict(b,t=b['t']*1000) for b in aggregate(rows,4)])
        crossings[s]=ema_cross_counts([dict(b,t=b['t']*1000) for b in rows])
        stops[s]={b['t']+HOUR:line for b,line in zip(rows,supertrend(rows)) if line}
    window={at:orders for at,orders in offers.items() if start<=at<end}
    e_filter={at:[o for o in orders if macro[o.symbol].allows(at*1000,o.side)] for at,orders in window.items()}
    g_filter={at:[o for o in orders if crossings[o.symbol].get(at*1000,4)<=3] for at,orders in window.items()}

    def bundle(selected,overlay=False):
        def run(a,b):
            args=tape,selected,trail,a,b,'FUNDED'
            engine=GStopOverlay(*args,stop_overlay=stops) if overlay else UpgradeCampaign(*args)
            return engine.run()
        return dict(eligible_signals=sum(map(len,selected.values())),
                    independent=[run(a,b) for a,b in zip(months,months[1:])],
                    continuous=run(start,end))
    return {'PRIMARY':bundle(window),'E_MACRO_GATE':bundle(e_filter),
            'G_CROSS_GUARD':bundle(g_filter),'G_SUPERTREND_STOP':bundle(window,overlay=True)}


def main():
    sources,manifests=load_campaign()
    reference=json.loads(gzip.decompress(PRIOR.read_bytes()))
    if manifests!=reference['inputs']:
        raise ValueError('The matched campaign input manifests changed')
    eg_raw=EG.read_bytes()
    eg=json.loads(eg_raw)
    for module in ('crypto_prop_idea.py','crypto_prop_iteration4.py','crypto_prop_iteration6.py'):
        source=Path(__file__).with_name(module)
        recorded=eg['sha256'][str(source.relative_to(ROOT.parents[1]))]
        if sha256(source.read_bytes()).hexdigest()!=recorded:
            raise ValueError(f'Saved E/G rule source changed: {module}')
    tape=Tape(sources)
    offers,trail=four_hour_lineup(tape.trade,START,END)
    signal_counts=Counter(o.engine for group in offers.values() for o in group)
    for engine in (FVG,DONCHIAN):
        if signal_counts[engine]!=reference['signals'][engine]:
            raise ValueError(f'Historical signal count changed: {engine}')
    dates=[epoch(m+'-01') for m in MONTHS if m>='2025-01']

    def run_lineup(selected):
        def replay(a,b,stage):
            return UpgradeCampaign(tape,selected,trail,a,b,stage).run()
        evaluation=[replay(a,a+90*DAY,'PHASE_1') for a in dates[:20]]
        fund=[replay(a,b,'FUNDED') for a,b in zip(dates,dates[1:]+[END])]
        return dict(challenge_summary=summary(evaluation),evaluation=evaluation,funded=fund,
                    funded_continuous=replay(START,END,'FUNDED'))

    primary=run_lineup(offers)
    matched_c1_c2={at:[o for o in orders if o.engine!=MOMENTUM] for at,orders in offers.items()}
    result=dict(schema='crypto-prop-c1-c2-c4/v1',prior_receipt_sha256=sha256(PRIOR.read_bytes()).hexdigest(),
                inputs=manifests,signals=signal_counts,funding_intervals=reference['funding_intervals'],
                saved_eg_sha256=sha256(eg_raw).hexdigest(),saved_eg_history_symbols=eg['scopes']['HISTORY']['symbols'],
                **primary,matched_c1_c2=run_lineup(matched_c1_c2),eg_diagnostics=eg_diagnostics(tape,offers,trail))
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(json.dumps(
        result,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    print('Verified matching archives',len(manifests),'4H signals',dict(signal_counts),flush=True)
    print('Challenge',json.dumps(result['challenge_summary']),flush=True)
    print('Funded locks',sum(sum(m['target_locks'] for m in x['months'].values()) for x in primary['funded']),
          'eligible payouts',sum(len(x['payouts']) for x in primary['funded']),flush=True)


if __name__=='__main__':
    main()
