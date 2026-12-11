"""Account-policy comparison from existing priced Signal Mode candidates, not a new OHLC simulation.
No live calls, holdout use or provider certification. All selections fixed before replay.
Intrabar equity is unavailable: closed balance and reserved stop risk are only proxies.
"""
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from heapq import heappush, heappop
import gzip, hashlib, json, math

ROOT = Path(__file__).resolve().parents[3]
DAY = 86400000
SCOPES = {('basis_shock', 'AAVEUSDT'), ('spot_breadth', 'DOGEUSDT'), ('swing_continuation', 'SOLUSDT')}
# Independently owned research scopes; no automatic VIP-to-order release.
PORTFOLIOS = {'HOURLY': SCOPES - {('swing_continuation','SOLUSDT')}, 'HOURLY_SWING': SCOPES}
FOLDS = ['december', 'winter', 'spring', 'summer', 'autumn']
FAMILIES = {'basis_shock','spot_breadth','swing_continuation','swing_pullback','c6_pullback'}
def select_training():
    p=ROOT/'docs/research/commercial-B-20261209/profit-discovery-tape.json.gz'
    raw=p.read_bytes(); d=json.loads(gzip.decompress(raw)); values=defaultdict(list)
    for r in d['rows']:
        a=r['arrivals']['0']
        if r['family'] in FAMILIES and 'gross_r' in a and a['until']<d['last']:
            values[(r['family'],r['symbol'])].append(a['gross_r']-a['funding_r']-.0015*a['side_notional_r'])
    eligible={k:v for k,v in values.items() if len(v)>=8 and sum(v)>0 and sum(x for x in v if x>0)>=1.2*max(1e-9,-sum(x for x in v if x<0))}
    selected=sorted(eligible,key=lambda k:(-sum(eligible[k]),k))[:8]
    PORTFOLIOS['TRAIN_STRESS_TOP8']=set(selected)
    return {str(p.relative_to(ROOT)):hashlib.sha256(raw).hexdigest()},selected

def stamp(t): return datetime.fromtimestamp(t/1000, timezone.utc).isoformat()
def load():
    rows, sources, spans = [], {}, []
    for fold in FOLDS:
        p=ROOT/'docs/research/commercial-B-20261209'/f'profit-{fold}-tape.json.gz'
        raw=p.read_bytes(); sources[str(p.relative_to(ROOT))]=hashlib.sha256(raw).hexdigest()
        d=json.loads(gzip.decompress(raw)); spans.append((d['first'],d['last']))
        rows.extend(r for r in d['rows'] if d['first']<=r['at']<d['last'] and any((r['family'],r['symbol']) in book for book in PORTFOLIOS.values()))
    assert all(a[1]==b[0] for a,b in zip(spans,spans[1:])), 'noncontiguous archive'
    assert len({r['id'] for r in rows})==len(rows), 'duplicate ids'
    return sorted(rows,key=lambda r:(r['at'],r['id'])),sources,spans[0][0],spans[-1][1]

def replay(rows,start,end,mode,portfolio,bps):
    initial=5000 if mode=='PERSONAL' else 25000
    balance=peak=day_open=initial; day=None; queue=[]; admitted=Counter(); results=[]; unsettled=[]
    phase='PHASE_1' if mode=='EVALUATION' else mode
    phase1=passed=target_at=None; guard=None; daily_locked=False; transition=False; max_reserved_dd=0.; seq=0
    phase_start=initial; stage_count=Counter(); phase_records=[]; blocked=Counter()
    def config():
        if phase=='PERSONAL': return (.02,.06,.20,None,False)
        if phase=='PHASE_1': return (.022 if balance>=phase_start*1.02 else .0165,.038,.085,.08,False)
        if phase=='PHASE_2': return (.0195 if balance>=phase_start*1.02 else .0145,.038,.085,.05,False)
        if phase=='FUNDED': return (.0025 if balance<phase_start*.964 else .0055,.038,.085,.05,False)
        return (.0035,.03,.06,.03,True)
    def floors():
        _,daily,dd,_,trail=config()
        basis=initial if phase=='PERSONAL' else phase_start
        return day_open-daily*(day_open if phase=='PERSONAL' else basis), (peak if trail or phase=='PERSONAL' else phase_start)-dd*basis
    def risk_reserved(): return sum(x[2]['risk'] for x in queue)
    def settle(at):
        nonlocal balance,peak,phase,phase_start,phase1,passed,target_at,guard,day,day_open,daily_locked,transition,max_reserved_dd
        while queue and queue[0][0]<=at:
            t,_,p=heappop(queue)
            if p['net'] is None:
                unsettled.append(p['id']);guard='UNRESOLVED_HISTORY';continue
            if day!=t//DAY: day=t//DAY;day_open=balance;daily_locked=False
            balance+=p['net'];peak=max(peak,balance)
            results.append(p['net']);stage_count[p['phase']]+=1
            max_reserved_dd=max(max_reserved_dd,1-(balance-risk_reserved())/peak)
            daily_floor,total_floor=floors()
            if balance<=total_floor:guard='CLOSED_BALANCE_TOTAL_GUARD'
            if balance<=daily_floor:daily_locked=True
            _,_,_,target,_=config()
            if target is not None and balance>=phase_start*(1+target):transition=True
            if transition and not queue and not guard:
                if target is None or balance<phase_start*(1+target):transition=False;continue
                phase_records.append({'stage':phase,'at':stamp(t),'balance':balance})
                if phase=='PHASE_1':phase1=t;phase='PHASE_2';balance=initial;phase_start=initial;peak=initial;day_open=initial;daily_locked=False;transition=False
                elif phase=='PHASE_2':passed=t;phase='FUNDED';balance=initial;phase_start=initial;peak=initial;day_open=initial;daily_locked=False;transition=False
                else:target_at=t;transition=False;guard='TARGET_LOCK'
        if day!=at//DAY:day=at//DAY;day_open=balance;daily_locked=False
    groups=defaultdict(list)
    for r in rows:
        if start<=r['at']<end and (r['family'],r['symbol']) in PORTFOLIOS[portfolio]: groups[r['at']].append(r)
    for at,group in sorted(groups.items()):
        settle(at)
        if guard or daily_locked or transition:continue
        by_symbol=defaultdict(list)
        for r in group:by_symbol[r['symbol']].append(r)
        for r in sorted((max(g,key=lambda z:(z.get('rank',0),z['id'])) for g in by_symbol.values() if len({z['side'] for z in g})==1),key=lambda z:(-z.get('rank',0),z['id'])):
            if len(queue)>=2 or any(x[2]['symbol']==r['symbol'] for x in queue) or phase!='PERSONAL' and queue:
                blocked['OCCUPANCY']+=1;continue
            a=r['arrivals']['0'];status=a['status']
            if status in ('invalid_plan','gap_before_entry','invalidated_before_arrival','target_before_arrival','entry_gap','outside_entry_zone'):
                blocked[status]+=1;continue
            entry=a.get('entry',r['price']);width=abs(r['price']-r['stop']);distance=r['side']*(entry-r['stop'])
            if not all(math.isfinite(x) and x>0 for x in (entry,width,distance)):blocked['INVALID_TERMS']+=1;continue
            rate=bps/10000; loss=distance+rate*(entry+r['stop']);base_risk,*_=config();daily_floor,total_floor=floors()
            reserve=risk_reserved();room=.9*min(balance-daily_floor,balance-total_floor)-reserve
            notional=sum(x[2]['notional'] for x in queue)
            units=min(base_risk*balance/loss,room/loss,(3*balance-notional)/entry)
            if units<=0:blocked['HEADROOM']+=1;continue
            net=(a['gross_r']-a['funding_r']-rate*a['side_notional_r'])*width*units if 'gross_r' in a else None
            seq+=1; admitted[phase]+=1
            heappush(queue,(a['until'],seq,{'id':r['id'],'symbol':r['symbol'],'risk':units*loss,'notional':units*entry,'net':net,'phase':phase}))
            max_reserved_dd=max(max_reserved_dd,1-(balance-risk_reserved())/peak)
    settle(end)
    if queue:unsettled.extend(x[2]['id'] for x in queue)
    if unsettled and guard is None:guard='UNRESOLVED_HISTORY'
    wins=[x for x in results if x>0];losses=[x for x in results if x<0]
    return {'mode':mode,'start':stamp(start),'end':stamp(end),'portfolio':portfolio,'bps_per_side':bps,'balance':round(balance,2),'return_pct':round(100*(balance/initial-1),3),'closed':len(results),'admitted':sum(admitted.values()),'admitted_by_stage':dict(admitted),'closed_by_stage':dict(stage_count),'win_rate':round(len(wins)/len(results),4) if results else None,'pf':round(sum(wins)/-sum(losses),4) if losses else None,'max_reserved_balance_dd_pct':round(100*max_reserved_dd,3),'phase1_at':stamp(phase1) if phase1 else None,'passed_at':stamp(passed) if passed else None,'full_under30':bool(passed and passed-start<=30*DAY),'payout_target_at':stamp(target_at) if target_at else None,'stage_records':phase_records,'terminal_stage':phase,'terminal_reason':guard,'unresolved':len(unsettled),'blocked':dict(blocked)}

def main():
    train,selected=select_training();rows,sources,start,end=load();sources.update(train);starts=list(range(start,end-30*DAY+1,30*DAY));cases=[]
    for book in PORTFOLIOS:
        for cost in (8,15):
            for t in starts:
                for mode in ('PERSONAL','FUNDED','INSTANT'):cases.append(replay(rows,t,t+30*DAY,mode,book,cost))
                cases.append(replay(rows,t,end,'EVALUATION',book,cost))
    summaries=[]
    for book in PORTFOLIOS:
        for cost in (8,15):
            for mode in ('PERSONAL','EVALUATION','FUNDED','INSTANT'):
                cs=[c for c in cases if (c['portfolio'],c['bps_per_side'],c['mode'])==(book,cost,mode)]
                summaries.append({'portfolio':book,'mode':mode,'bps_per_side':cost,'starts':len(cs),'mean_return_pct':round(sum(c['return_pct'] for c in cs)/len(cs),3),'positive_cases':sum(c['return_pct']>0 for c in cs),'full_passes':sum(bool(c['passed_at']) for c in cs),'under30':sum(c['full_under30'] for c in cs),'target_locks':sum(bool(c['payout_target_at']) for c in cs),'unresolved_cases':sum(c['unresolved']>0 for c in cs),'entries':sum(c['admitted'] for c in cs),'max_reserved_balance_dd_pct':max(c['max_reserved_balance_dd_pct'] for c in cs)})
    print(json.dumps({'scope':'REUSED_PRICED_SIGNAL_CANDIDATE_LEDGER_DIAGNOSTIC','limitations':'No intrabar account equity or actual provider orders; risk uses stop reserve, not guarantee. 30-day rolling starts, fixed 3x notional cap, stage resets simulated, target locks not verified payouts. 8/15bps per side include modeled friction, signed funding retained. Missing paths halt further entries if admitted. Named perpetual scopes plus a fixed top-eight selection trained only on June–August 2025 stressed returns. All history was used in prior research, not independent holdout. No Spot-to-perp conversion or full new 11-engine replay.', 'sources':sources,'training_selected_scopes':selected,'cases':cases,'summary':summaries},indent=2,allow_nan=False))
if __name__=='__main__':main()
