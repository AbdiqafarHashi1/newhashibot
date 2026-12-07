"""Frozen multi-family development comparison. No download, no final holdout access."""
import gzip
import hashlib
import importlib.util
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'scripts/research/gold-turbo'))
from crypto_personal_screen import Account
from prepare_crypto_validation import aggregate

OUT=ROOT/'docs/research/mission1-20261202'
PRIMARY='crypto.launch-trend-pullback-48-1.5-5'


def enforce_period(data,protocol):
    from datetime import datetime
    stamp=lambda x:int(datetime.fromisoformat(x.replace('Z','+00:00')).timestamp()*1000)
    start,end=map(stamp,protocol['development_period'])
    hstart,hend=map(stamp,(protocol['final_holdout']['start'],protocol['final_holdout']['end_exclusive']))
    if data['start']!=start or data['end']!=end:raise ValueError('FROZEN_DEVELOPMENT_PERIOD_REQUIRED')
    if start<hend and end>hstart:raise ValueError('FINAL_HOLDOUT_EMBARGO')
    return start,end


def prepare():
    data=json.loads((ROOT/'.tmp/personal-crypto-input.json').read_text())
    protocol=json.loads((OUT/'crypto-development-protocol.json').read_text());enforce_period(data,protocol)
    for fs in data['frames'].values():
        if '15m' not in fs:fs['15m']=aggregate(fs['5m'],'5m','15m')
    (ROOT/'.tmp/mission1-crypto-input.json').write_text(json.dumps(data,separators=(',',':')))
    print('Prepared retained development input without fetching market data')


class DevelopmentAccount(Account):
    def __init__(self,*args,profile,timing,**kwargs):
        super().__init__(*args,**kwargs);self.profile=profile;self.timing=timing;self.envelope_dd=0.;self.peak_positions=0
    def step(self,at,ending,opening,signals,funding,marks):
        # Not a simultaneous price path: conservative OHLC diagnostic only.
        adverse={sym:(ending[sym]['l'] if p['side']==1 else ending[sym]['h'])
                 for sym,p in self.positions.items() if sym in ending and p['opened']<=ending[sym]['t']}
        eq=self.equity({**marks,**adverse})
        self.envelope_dd=max(self.envelope_dd,100*(self.peak-eq)/self.peak)
        super().step(at,ending,opening,signals,funding,marks)
        self.peak_positions=max(self.peak_positions,len(self.positions))


def main():
    protocol=json.loads((OUT/'crypto-development-protocol.json').read_text())
    raw=(ROOT/'.tmp/mission1-crypto-input.json').read_bytes();data=json.loads(raw);start,end=enforce_period(data,protocol)
    candidate_raw=(ROOT/'.tmp/mission1-crypto-signals.json').read_bytes();new=json.loads(candidate_raw)
    if hashlib.sha256(raw).hexdigest()!=new['input_sha256']:raise ValueError('SIGNAL_INPUT_CHANGED')
    original=json.loads(gzip.decompress((ROOT/'docs/research/personal-edge-20261127/fresh-crypto-signals.json.gz').read_bytes()))
    signals=[s for s in original['signals'] if s['strategy_id']==PRIMARY]+new['signals']
    challengers=[c['id'] for c in new['configs']]
    lineups={PRIMARY:[PRIMARY],**{c:[c] for c in challengers},**{f'PRIMARY_PLUS_{c}':[PRIMARY,c] for c in challengers}}
    accounts=[DevelopmentAccount(name,ids,capital,1,10,stress,data['specs'],start,end,
               limits=limits,profile=profile,timing=timing)
              for name,ids in lineups.items() for capital in protocol['capital']
              for profile,limits in protocol['profiles'].items()
              for timing in ('NEXT_OPEN','VIP_15MIN_DELAY') for stress in (False,True)]
    opening=defaultdict(dict);ending=defaultdict(dict);funding=defaultdict(lambda:defaultdict(list));scheduled=defaultdict(list)
    widths={'5m':300000,'15m':900000}
    for symbol,prices in data['prices'].items():
        width=widths[prices['timeframe']]
        for b in prices['rows']:
            opening[b['t']][symbol]=b;ending[b['t']+width][symbol]=b
    for symbol,rows in data['funding'].items():
        for f in rows:funding[int(f['fundingTime'])][symbol].append(f)
    for s in signals:
        for timing,delay in [('NEXT_OPEN',0),('VIP_15MIN_DELAY',900000)]:
            due=s['at']+delay
            if due<end:scheduled[(due,timing)].append(s)
    times=sorted(set(opening)|set(ending)|set(funding));marks={}
    for at in times:
        if not start<=at<=end:continue
        for sym,b in ending[at].items():marks[sym]=b['c']
        for sym,b in opening[at].items():marks[sym]=b['o']
        for timing in ('NEXT_OPEN','VIP_15MIN_DELAY'):
            candidates=sorted(scheduled[(at,timing)],key=lambda s:(-abs(s['target']-s['reference'])/abs(s['reference']-s['stop']),s['strategy_id'],s['symbol'])) if at<end else []
            for a in accounts:
                if a.timing==timing:a.step(at,ending[at],opening[at],candidates,funding[at],marks)
    results=[];receipts={}
    for a in accounts:
        result=a.finish(marks);result['profile']=a.profile;result['timing']=a.timing
        result['limits']=a.limits;result['adverse_ohlc_envelope_dd_pct']=a.envelope_dd;result['peak_positions']=a.peak_positions
        result['side_cash']={side:math.fsum(d['net'] for d in a.decisions if ('LONG' if d['entry']>d['initial_stop'] else 'SHORT')==side) for side in ('LONG','SHORT')}
        result['monthly']=[{'month':'2026-11','complete_month':False,'return_pct':result['return_pct']}]
        result['median_complete_monthly_return_pct']=None;result['profitable_complete_month_pct']=None
        key=f'{a.name}:{a.initial}:{a.profile}:{a.timing}:{a.stress}'
        results.append(result);receipts[key]={'decisions':a.decisions,'exit_fills':a.fills}
    payload={'protocol':protocol,'input_sha256':hashlib.sha256(raw).hexdigest(),'candidate_signals_sha256':hashlib.sha256(candidate_raw).hexdigest(),
             'source_hashes':{str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [Path(__file__),ROOT/'scripts/research/gold-turbo/crypto_personal_screen.py',ROOT/'supabase/functions/_shared/mission1-crypto-candidates.ts']},
             'signal_counts':new['counts'],'signal_rejections':new['rejected'],'results':results,'receipts':receipts,
             'limitations':['Known single partial month, no untouched validation or monthly consistency estimate.','Current filters and approximate liquidation model; no historical order-book/spread/mark or broker fill proof.','Independent account replay is NOT production Brain authorization/arbitration/management parity.','VIP delay is native-bar sensitivity; no verified Telegram transport or subscriber fills.','Adverse OHLC envelope combines potentially nonsimultaneous extremes; sampled equity can understate true drawdown.','Fixed 1% per decision in both profiles; exposure/admission budgets differ, leverage is unchanged.','All portfolio hypotheses retained, including failed components; no automatic promotion.']}
    (OUT/'crypto-development-receipts.json.gz').write_bytes(gzip.compress(json.dumps(payload,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    payload.pop('receipts');(OUT/'crypto-development-summary.json').write_text(json.dumps(payload,indent=2,allow_nan=False)+'\n')
    print('Audited',len(results),'new development cases')
    for r in results:
        if r['capital']==500 and r['timing']=='NEXT_OPEN' and not r['stress']:
            print(r['profile'],r['lineup'],round(r['return_pct'],2),round(r['close_sampled_drawdown_pct'],2),r['closed_decisions'],r['profit_factor'])


if __name__=='__main__':
    prepare() if '--prepare' in sys.argv else main()
