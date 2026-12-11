"""Rebuild channel portfolios from the retained, pre-outcome proposal tapes."""
import gzip, hashlib, json, sys
from collections import Counter
from pathlib import Path

ROOT=Path(__file__).resolve().parents[3]
OUT=ROOT/'docs/research/integrated-signal-mode'
FX=OUT.parent/'forex-vip-strategy-layer'
def read(path): return json.loads(gzip.decompress(path.read_bytes()))
def digest(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def save(name,data): (OUT/(name+'.json')).write_text(json.dumps(data,indent=2,allow_nan=False,default=lambda scalar:scalar.item())+'\n')

def crypto():
    sys.path.insert(0,str(ROOT/'scripts/research/commercial-b'))
    from signal_mode_study import admit_rows, offers, prepared, score
    from profit_first import HERE
    families=['basis_shock','spot_breadth','swing_continuation']
    groups={label:dict(families=fs,route=True) for label,fs in
            [(f,[f]) for f in families]+[('hourly_pair',families[:2]),('pair_and_swing',families)]}
    books={k:[] for k in groups}; dates=[]; sources={}
    for fold in ('winter','spring','summer','autumn'):
        data=offers(fold); dates+=prepared(data); sources[fold]=digest(HERE/f'profit-{fold}-tape.json.gz')
        assert set(families)<=data['configs'].keys()
        for k,rows in admit_rows(data['rows'],groups).items(): books[k]+=rows
    result={}
    for name,rows in books.items():
        result[name]=score(rows,dates)
        for arm,s in result[name].items():
            lag=arm.split('m/')[0]
            actions=Counter(r['day'] for r in rows if 'exit_day' in r['arrivals'][lag])
            s['days_with_five']=sum(actions[d]>=5 for d in dates)
            del s['daily_exit_r'], s['daily_admissions']
    symbols={}
    for fold in ('discovery','december','winter','spring','summer','autumn'):
        tape=offers(fold); ds=prepared(tape);sources[fold]=digest(HERE/f'profit-{fold}-tape.json.gz')
        selected=admit_rows(tape['rows'],{f:dict(families=[f],route=True) for f in families})
        for f,rows in selected.items():
            for symbol in sorted({r['symbol'] for r in rows}):
                arms=score([r for r in rows if r['symbol']==symbol],ds)
                symbols.setdefault(f,{}).setdefault(symbol,{})[fold]={arm:{k:v for k,v in stats.items() if k in
                   ('completed','profit_factor','net_r','expectancy_r','closed_drawdown_r')} for arm,stats in arms.items()}
    save('crypto-portfolios',dict(sources=sources,books=result,symbol_blocks=symbols))

def book(events,dates):
    result={}
    for arm in ('0','5','15','5_stress','15_stress'):
        states=Counter(); settled=[]
        for e in events:
            out=e['outcomes'][arm]; states[out.get('state')]+=1
            if isinstance(out.get('net_r'),(float,int)): settled.append((out['exit_at'],e,out['net_r']))
        settled.sort(key=lambda t:(t[0],t[1]['identity'])); rs=[r for _,_,r in settled]
        wins=sum(max(0,r) for r in rs); losses=-sum(min(0,r) for r in rs)
        months={d[:7]:0. for d in dates}
        from datetime import datetime, timezone
        for t,e,r in settled: months[datetime.fromtimestamp(t*60,timezone.utc).strftime('%Y-%m')]+=r
        rate=Counter(e['day'] for _,e,r in settled)
        equity=peak=drawdown=0.
        for value in rs:
            equity+=value; peak=max(peak,equity);drawdown=max(drawdown,peak-equity)
        result[arm]=dict(plans=len(events),closes=len(rs),net_r=sum(rs),pf=wins/losses if losses else None,
            expectancy_r=sum(rs)/len(rs) if rs else None,wins=sum(r>0 for r in rs),drawdown_r=drawdown,
            weekdays=len(dates),closes_per_weekday=len(rs)/len(dates),days_with_five=sum(rate[d]>=5 for d in dates),
            monthly_r=months,states=states)
    return result

def forex():
    sources={}; gold=[]; days=[]; common=[]; main=[]; rotation=[]
    for block in ['october2025','january2026','discovery','transfer','june','july']:
        p=(OUT if block.endswith(('2025','2026')) else FX)/(block+'-gold-control.json.gz')
        d=read(p); sources[p.name]=digest(p); days+=d['dates']; gold+=d['scanned']
        if block in ('discovery','transfer'):
            other=FX/(block+'-paths.json.gz'); src=read(other); sources[other.name]=digest(other)
            same=sorted(set(d['dates']) & set(src['dates'])); common+=same
            main += [e for e in d['scanned'] if e['day'] in same]
            rotation += [e for e in src['events'] if e['day'] in same and e['key']=='FX-BALANCE' and e['symbol']=='XAUUSD']
    until=0; taken=[]
    for e in sorted(main+rotation,key=lambda e:(e['at'],e['identity'])):
        if e['at']<until: continue
        taken.append(e)
        # Reserve the full published horizon without peeking at subscriber fills or exit order.
        until=e['at']+e['hold']
    save('forex-portfolios',dict(sources=sources,books={'h1_all':book(gold,days),'h1_common':book(main,common),
      'rotation_common':book(rotation,common),'h1_and_rotation_common':book(taken,common)},combined_admissions=dict(Counter(e['key'] for e in taken)),
      combined_policy='One XAUUSD reservation until the published deadline; conservative occupancy sensitivity on shared dates, calendar clearance assumed.'))
if __name__=='__main__':
    crypto()
    forex()
