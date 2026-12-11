"""Two passes on previously priced development receipts. No raw history acquisition."""
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

from portfolios import OUT, FX, digest, read, save

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'commercial-b'))
from signal_mode_study import admit_rows, offers, prepared

SCOPES = {'basis_shock': 'AAVEUSDT', 'spot_breadth': 'DOGEUSDT', 'swing_continuation': 'SOLUSDT'}
ARMS = {'0m/ordinary': (0, 8), '5m/ordinary': (5, 8), '15m/ordinary': (15, 8),
        '0m/adverse': (0, 15), '5m/adverse': (5, 15), '15m/adverse': (15, 15)}
FX_ARMS = {'0m/ordinary':'0', '5m/ordinary':'5', '15m/ordinary':'15', '5m/adverse':'5_stress', '15m/adverse':'15_stress'}
PHASES = {'screen': (['discovery','december'], ['october2025','january2026','discovery']),
          'validate': (['winter','spring','summer','autumn'], ['transfer','june','july'])}
def day(t):
    return datetime.fromtimestamp(t/1000, timezone.utc).date().isoformat()
def fx_record(r):
    arms={}
    for key, arm in FX_ARMS.items():
        a=r['outcomes'][arm]
        arms[key]=dict(state=a['state'])
        if a.get('net_r') is not None:
            arms[key].update(r=a['net_r'],end=a.get('exit_time_bounds_ms',[a['exit_at']*60_000]*2)[-1])
    return dict(id=r['identity'],family=r['key'],symbol=r['symbol'],at=r['at']*60_000,day=r['day'],arms=arms)
def crypto_record(r):
    arms={}
    for k,(lag,bps) in ARMS.items():
        a=r['arrivals'][str(lag)];f=dict(state=a['status'])
        if 'exit_day' in a:
            f.update(r=a['gross_r']-a['funding_r']-bps/10_000*a['side_notional_r'],end=a['until'])
        elif 'gross_r' in a: f['state']='cutoff'
        arms[k]=f
    return dict(id=r['id'],family=r['family'],symbol=r['symbol'],at=r['at'],day=r['day'],arms=arms)
def stats(events,dates):
    if not dates:return {}
    res={}
    for arm in sorted({k for e in events for k in e['arms']} or FX_ARMS):
        if any(arm not in e['arms'] for e in events):continue
        fills=sorted(((e['arms'][arm],e['id']) for e in events if 'r' in e['arms'][arm]),key=lambda x:(x[0]['end'],x[1]))
        net=peak=dd=gain=loss=0.;wins=0;monthly={m[:7]:0. for m in dates}
        for f,_ in fills:
            r=f['r'];net+=r;peak=max(peak,net);dd=max(dd,peak-net);gain+=max(r,0);loss-=min(r,0);wins+=r>0
            m=day(f['end'])[:7];monthly[m]=monthly.get(m,0)+r
        n=len(fills);nd=len(set(dates));actions=Counter(e['day'] for e in events)
        res[arm]=dict(plans=len(events),closes=n,wins=wins,win_rate=wins/n if n else None,pf=gain/loss if loss else None,
          net_r=net,expectancy_r=net/n if n else None,dd_r=dd,days=nd,confirmations_per_day=len(events)/nd,closes_per_day=n/nd,
          five_confirmation_days=sum(v>=5 for v in actions.values()),monthly_net_r=monthly,states=dict(Counter(e['arms'][arm]['state'] for e in events)))
    return res

def recover(phase):
    crypto_folds,fx_folds=PHASES[phase]
    by=defaultdict(list);days=defaultdict(list);sources={};blocks={}
    def add(k,ds,events):
        by[k].extend(events);days[k].extend(ds);blocks.setdefault(k,{})[fold]=stats(events,ds)['0m/ordinary']
    for fold in crypto_folds:
        p=OUT.parent/'commercial-B-20261209'/f'profit-{fold}-tape.json.gz';sources[p.name]=digest(p)
        tape=offers(fold);ds=prepared(tape);rows=tape['rows']
        groups={f:{'families':[f],'route':True} for f in SCOPES}
        all_named=[r for r in rows if SCOPES.get(r['family'])==r['symbol']]
        for f,x in admit_rows(rows,groups).items():add(f+'/all',ds,list(map(crypto_record,x)))
        for f,x in admit_rows(all_named,groups).items():add(f+'/'+SCOPES[f],ds,list(map(crypto_record,x)))
        for nm,fs in [('hourly',['basis_shock','spot_breadth']),('hourly_and_swing',list(SCOPES))]:
            x=admit_rows(all_named,{'book':{'families':fs,'route':True}})['book']
            add('private_compare/'+nm,ds,list(map(crypto_record,x)))
    for fold in fx_folds:
        p=(OUT if fold.endswith(('2025','2026')) else FX)/(fold+'-gold-control.json.gz');sources[p.name]=digest(p)
        d=read(p);add('FX-GOLD-H1-MOMENTUM/XAUUSD',d['dates'],list(map(fx_record,d['scanned'])))
        if fold not in ('discovery','transfer'):continue
        for filename,family,syms in [('followup','FX-H1-PULLBACK',['GBPUSD','USDJPY']),('paths','FX-BALANCE',['XAUUSD'])]:
            p=FX/f'{fold}-{filename}.json.gz';sources[p.name]=digest(p);d=read(p)
            for s in syms:
                ev=[fx_record(e) for e in d['events'] if e['key']==family and e['symbol']==s]
                add(family+'/'+s,d['dates'],ev)
    summaries={k:stats(v,days[k]) for k,v in by.items()}
    result=dict(stage=phase,source_sha256=sources,books=summaries,blocks=blocks)
    save('final-recovery-'+phase,result)
    return by,days
if __name__=='__main__':
    recover(sys.argv[1])
