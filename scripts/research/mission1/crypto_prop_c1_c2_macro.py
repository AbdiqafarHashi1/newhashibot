"""Matched C1+C2 replay with E's 4H entry gate and Verification sizing isolation."""
from collections import Counter,defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path
from statistics import median

from crypto_prop_2step_campaign import Campaign,END,START,Tape,summary
from crypto_prop_2step_data import MONTHS,SYMBOLS,epoch,load_campaign
from crypto_prop_2step_signals import DAY,DONCHIAN,FVG,aggregate,four_hour
from crypto_prop_iteration6 import MacroTrend

ROOT=Path(__file__).resolve().parents[3]/'docs/research'
OUT=ROOT/'crypto-prop-c1-c2-macro-20261207'
REFERENCE=ROOT/'crypto-prop-4h-upgrade-20261207/receipt.json.gz'
EG=ROOT/'crypto-prop-native-bracket-20261205/receipt.json'
ENGINES=(FVG,DONCHIAN)


def lineup(trade):
    offers=defaultdict(list)
    trail={}
    for s in SYMBOLS:
        orders,trail[s]=four_hour(s,list(trade[s].values()))
        for at,group in orders.items():
            if START<=at<END:
                offers[at].extend(group)
    for group in offers.values():
        group.sort(key=lambda o:(ENGINES.index(o.engine),SYMBOLS.index(o.symbol),-o.side))
    return offers,trail


def macro_filter(trade,offers,symbols=SYMBOLS):
    gates={s:MacroTrend([dict(row,t=row['t']*1000) for row in aggregate(list(trade[s].values()),4)])
           for s in symbols}
    return {at:[o for o in group if gates[o.symbol].allows(at*1000,o.side)]
            for at,group in offers.items()}


class TwoEngineCampaign(Campaign):
    risk={'PHASE_1':.0115,'PHASE_2':.011,'FUNDED':.0055}
    daily_breaker=.022
    funded_profit=.045

    def enter(self,signal,quotes,marks):
        if signal.engine not in ENGINES:
            self.counters['unapproved_engine']+=1
            return
        super().enter(signal,quotes,marks)


class Verification90Campaign(TwoEngineCampaign):
    risk={**TwoEngineCampaign.risk,'PHASE_2':.009}


def challenge_summary(cases):
    result=summary(cases)
    elapsed=[(a['phases'][1]['passed_at']-a['phases'][0]['passed_at'])/DAY
             for a in cases if len(a['phases'])==2]
    result['median_verification_days']=median(elapsed) if elapsed else None
    return result


def main():
    sources,manifests=load_campaign()
    prior_raw=REFERENCE.read_bytes()
    prior=json.loads(gzip.decompress(prior_raw))
    if manifests!=prior['inputs']:
        raise ValueError('The matched Binance input manifests changed')
    eg_raw=EG.read_bytes()
    eg=json.loads(eg_raw)
    for module in ('crypto_prop_idea.py','crypto_prop_iteration6.py'):
        path=Path(__file__).resolve().with_name(module)
        expected=eg['sha256'][str(path.relative_to(ROOT.parents[1]))]
        if sha256(path.read_bytes()).hexdigest()!=expected:
            raise ValueError(f'Saved E gate source changed: {module}')

    tape=Tape(sources)
    raw,trail=lineup(tape.trade)
    counts=Counter(o.engine for group in raw.values() for o in group)
    if any(counts[e]!=prior['signals'][e] for e in ENGINES):
        raise ValueError('Historical C1/C2 signal counts changed')
    gated=macro_filter(tape.trade,raw)
    months=[epoch(m+'-01') for m in MONTHS if m>='2025-01']
    saved=prior['matched_c1_c2']['evaluation']
    if [a['start'] for a in saved]!=months[:20] or any(a['end']-a['start']!=90*DAY for a in saved):
        raise ValueError('Historical Challenge cohorts changed')

    def evaluate(offers,engine):
        return [engine(tape,offers,trail,a,a+90*DAY,'PHASE_1').run() for a in months[:20]]

    evaluation=evaluate(gated,TwoEngineCampaign)
    gate_only=evaluate(gated,Verification90Campaign)
    sizing_only=evaluate(raw,TwoEngineCampaign)
    fund=[TwoEngineCampaign(tape,gated,trail,a,b,'FUNDED').run()
          for a,b in zip(months,months[1:]+[END])]
    continuous=TwoEngineCampaign(tape,gated,trail,START,END,'FUNDED').run()
    result=dict(schema='crypto-prop-c1-c2-macro/v1',reference_sha256=sha256(prior_raw).hexdigest(),
                saved_eg_sha256=sha256(eg_raw).hexdigest(),inputs=manifests,
                raw_signals=counts,gated_signals=Counter(o.engine for g in gated.values() for o in g),
                challenge_summary=challenge_summary(evaluation),evaluation=evaluation,funded=fund,
                funded_continuous=continuous,sensitivities={
                    'saved_ungated_090':dict(challenge_summary=challenge_summary(saved)),
                    'gated_090':dict(challenge_summary=challenge_summary(gate_only),evaluation=gate_only),
                    'ungated_110':dict(challenge_summary=challenge_summary(sizing_only),evaluation=sizing_only)})
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(json.dumps(
        result,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    print('Archives',len(manifests),'raw',dict(counts),'gated',dict(result['gated_signals']),flush=True)
    print('Challenge',json.dumps(result['challenge_summary']),flush=True)
    print('Funded',sum(len(x['payouts']) for x in fund),'continuous',continuous['failure'],
          len(continuous['payouts']),flush=True)


if __name__=='__main__':
    main()
