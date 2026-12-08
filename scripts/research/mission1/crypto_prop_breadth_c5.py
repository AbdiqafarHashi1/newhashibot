"""Replay BTC breadth, portfolio-exclusive C5 and staged equity throttling."""
from collections import Counter
import gzip
from hashlib import sha256
import json
from pathlib import Path
from statistics import mean, pstdev

from crypto_prop_2step_campaign import CAPITAL,START,END,Campaign,Tape
from crypto_prop_2step_data import HOUR,MONTHS,epoch,load_campaign
from crypto_prop_2step_signals import DAY,DONCHIAN,FVG,Signal,aggregate
from crypto_prop_c1_c2_macro import challenge_summary,lineup,macro_filter
from crypto_prop_idea import atr,rsi
from crypto_prop_iteration4 import adx

ROOT=Path(__file__).resolve().parents[3]/'docs/research'
OUT=ROOT/'crypto-prop-breadth-c5-20261207'
REFERENCE=ROOT/'crypto-prop-c1-c2-macro-20261207/receipt.json.gz'
CHOP='C5_BOLLINGER_RECLAIM'
CHOP_SYMBOLS=('BTCUSDT','ETHUSDT')
TRENDS=(FVG,DONCHIAN)


def btc_adx_clock(trade):
    bars=aggregate(list(trade['BTCUSDT'].values()),4)
    return {
        bar['t'] + 4*HOUR: strength
        for bar, strength in zip(bars, adx(bars, 14))
        if strength is not None
    }


def chop_signals(symbol,rows,breadth,start,end):
    if symbol not in CHOP_SYMBOLS:
        return
    bars=aggregate(rows,4)
    widths,strength=atr(bars,14),rsi(bars)
    bands={}
    for i in range(19,len(bars)):
        closes=[b['c'] for b in bars[i-19:i+1]]
        mid,width=mean(closes),2.2*pstdev(closes)
        bands[i]=(mid-width,mid+width)
        b,prior=bars[i],bars[i-1]
        at=b['t']+4*HOUR
        if (
            not start <= at < end
            or breadth.get(at, float('inf')) >= 20
            or i-1 not in bands
            or not widths[i]
            or strength[i-1] is None
            or prior['t'] + 4*HOUR != b['t']
        ):
            continue
        for side,band,extreme,threshold in ((1,0,'l',25),(-1,1,'h',75)):
            if (
                side * (prior['c']-bands[i-1][band]) < 0
                and side * (strength[i-1]-threshold) < 0
                and side * (b['c']-b['o']) > 0
                and side * (b['c']-bands[i][band]) > 0
            ):
                stop=side*min(side*x[extreme] for x in (prior,b))-side*.5*widths[i]
                yield at,Signal(symbol,CHOP,side,stop)


class BreadthCampaign(Campaign):
    throttle_enabled=True
    daily_breaker=.022
    funded_profit=.045
    normal_risk={'PHASE_1':.012,'PHASE_2':.011,'FUNDED':.006}
    protected_risk={'PHASE_1':.0055,'PHASE_2':.0055,'FUNDED':.003}

    def __init__(self,*args,breadth):
        super().__init__(*args)
        self.breadth=breadth
        self.throttled=False
        self.protection_events=[]
        self.min_observed_equity=CAPITAL

    @property
    def risk(self):
        return self.protected_risk if self.throttled else self.normal_risk

    def fixed_reward(self,engine):
        return 1.65 if engine==CHOP else super().fixed_reward(engine)

    def break_even_trigger(self,engine):
        return None if engine==CHOP else super().break_even_trigger(engine)

    def observe(self,value,at,peak=True):
        super().observe(value,at,peak)
        self.min_observed_equity=min(self.min_observed_equity,value)
        if self.failure or not self.throttle_enabled:
            return
        if not self.throttled and value<CAPITAL*.97-1e-7:
            self.throttled=True
            self.protection_events.append(dict(at=at,stage=self.stage,equity=value,state='PROTECTED'))
        elif self.throttled and peak and value>CAPITAL*.99+1e-7:
            self.throttled=False
            self.protection_events.append(dict(at=at,stage=self.stage,equity=value,state='NORMAL'))

    def advance(self,quotes,when):
        previous=self.stage
        super().advance(quotes,when)
        if self.stage!=previous:
            self.throttled=False

    def release_chop(self,quotes,reason):
        for symbol,p in list(self.positions.items()):
            if p.signal.engine==CHOP:
                self.exit(symbol,quotes[symbol]['o'],self.at,reason)
                self.counters[reason.lower()]+=1

    def opening_stops(self,quotes):
        super().opening_stops(quotes)
        if self.breadth.get(self.at,-1)>=20:
            self.release_chop(quotes,'C5_REGIME_EXIT')

    def enter(self,signal,quotes,marks):
        if self.failure or self.paused or self.locked:
            return
        engine=signal.engine
        strength=self.breadth.get(self.at)
        if engine==CHOP:
            if (signal.symbol not in CHOP_SYMBOLS or strength is None or strength>=20
                    or any(p.signal.engine in TRENDS for p in self.positions.values())):
                self.counters['c5_regime_or_trend_inventory_block']+=1
                return
        elif engine in TRENDS:
            if engine==DONCHIAN and (strength is None or strength<22):
                self.counters['c2_breadth_block']+=1
                return
            if any(p.signal.engine==CHOP for p in self.positions.values()):
                _,fill,stop=self.entry_prices(signal,quotes)
                if stop>0 and signal.side*(fill-stop)>0 and not self.btc_blocks(signal):
                    self.release_chop(quotes,'C5_RELEASE_FOR_TREND')
                    self.funded_lock(quotes,'o',self.at)
                    self.observe(self.equity(marks,'o'),self.at)
                    if self.failure or self.paused or self.locked:
                        return
                else:
                    self.counters['invalid_trend_intent_with_c5_inventory']+=1
                    return
        else:
            self.counters['unapproved_engine']+=1
            return
        before=len(self.entries)
        super().enter(signal,quotes,marks)
        if len(self.entries)>before:
            self.entries[-1]['protection']=self.throttled
            if self.throttled:
                self.counters['protected_entries']+=1

    def run(self):
        result=super().run()
        result['protection_events']=self.protection_events
        result['min_observed_equity']=self.min_observed_equity
        return result


class UnthrottledBreadthCampaign(BreadthCampaign):
    throttle_enabled=False


def main():
    sources,manifests=load_campaign()
    reference_raw=REFERENCE.read_bytes()
    previous=json.loads(gzip.decompress(reference_raw))
    if manifests!=previous['inputs']:
        raise ValueError('The saved E-gated Binance input manifests changed')
    tape=Tape(sources)
    raw,trail=lineup(tape.trade)
    macro=macro_filter(tape.trade,raw)
    if Counter(o.engine for group in macro.values() for o in group)!=previous['gated_signals']:
        raise ValueError('Saved E-gated C1/C2 signals changed')
    breadth=btc_adx_clock(tape.trade)
    trends = {
        at: [
            signal for signal in group
            if signal.engine == FVG or (signal.engine == DONCHIAN and breadth.get(at, -1) >= 22)
        ]
        for at, group in macro.items()
    }
    offers={at:list(group) for at,group in trends.items()}
    for symbol in CHOP_SYMBOLS:
        for at,signal in chop_signals(symbol,list(tape.trade[symbol].values()),breadth,START,END):
            offers.setdefault(at,[]).append(signal)
    months=[epoch(m+'-01') for m in MONTHS if m>='2025-01']
    if [x['start'] for x in previous['evaluation']]!=months[:20]:
        raise ValueError('Saved Challenge start dates changed')

    def replay(a,b,stage,selected=offers,engine=BreadthCampaign):
        return engine(tape,selected,trail,a,b,stage,breadth=breadth).run()

    evaluation=[replay(a,a+90*DAY,'PHASE_1') for a in months[:20]]
    fund=[replay(a,b,'FUNDED') for a,b in zip(months,months[1:]+[END])]
    continuous=replay(START,END,'FUNDED')
    diagnostic=[replay(a,a+90*DAY,'PHASE_1',trends) for a in months[:20]]
    control_continuous=replay(START,END,'FUNDED',trends)
    unthrottled=[replay(a,a+90*DAY,'PHASE_1',engine=UnthrottledBreadthCampaign) for a in months[:20]]
    unthrottled_continuous=replay(START,END,'FUNDED',engine=UnthrottledBreadthCampaign)
    receipt=dict(schema='crypto-prop-breadth-c5-protection/v1',
                 previous_receipt_sha256=sha256(reference_raw).hexdigest(),inputs=manifests,
                 signals=Counter(o.engine for batch in offers.values() for o in batch),
                 c5_candidates=[dict(at=at,symbol=o.symbol,side=o.side,stop=o.stop,btc_adx=breadth[at])
                                for at,batch in offers.items() for o in batch if o.engine==CHOP],
                 challenge_summary=challenge_summary(evaluation),evaluation=evaluation,funded=fund,
                 funded_continuous=continuous,without_c5=dict(challenge_summary=challenge_summary(diagnostic),
                    evaluation=diagnostic,funded_continuous=control_continuous),
                 without_throttle=dict(challenge_summary=challenge_summary(unthrottled),
                    evaluation=unthrottled,funded_continuous=unthrottled_continuous))
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(
        json.dumps(receipt,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    print('Challenge',receipt['challenge_summary'],flush=True)
    print('Funded standalone',sum(len(x['payouts']) for x in fund),'continuous',continuous['failure'],
          len(continuous['payouts']),flush=True)
    print('Without C5',receipt['without_c5']['challenge_summary'],control_continuous['failure'],flush=True)
    print('Without throttle',receipt['without_throttle']['challenge_summary'],unthrottled_continuous['failure'],flush=True)


if __name__=='__main__':
    main()
