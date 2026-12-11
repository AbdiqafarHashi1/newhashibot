"""Focused Phase 2 trend ensemble: paper-inspired adaptation, not exact replication.
No live release. Use only archived development dates, verified funding and marks.
"""
import argparse,json
from collections import defaultdict,Counter
from copy import deepcopy
from pathlib import Path
import crypto_prop_2step_campaign as campaign
import crypto_prop_2step_data as data
from crypto_prop_2step_signals import Signal,aggregate
from crypto_prop_idea import atr
from crypto_prop_profiles import load_profiles
from phase2_edge_discovery import (EXTRA,START,END,DAY,SYMBOL_UNIVERSE,ENGINES,
    Discovery,DiscoveryInstant,PersonalProxy,baseline,personal_h4,rows_for,funded_candidate,
    evaluation_row,summarize,MONTH_STARTS,PERSONAL_H4)
# Only data-quality failures can exclude a proposed contract; never rank on P&L.
RESERVES=('ICPUSDT','SANDUSDT','MANAUSDT','GALAUSDT','ALGOUSDT','FLOWUSDT')
ENSEMBLE='MULTIHORIZON_TREND_V1'
HORIZONS=(12,24,48,96) # completed H4 bars, new adaptation rather than original paper horizons

def load_verified(width):
    data.MONTHS=tuple(m for m in data.MONTHS if m<'2026-11')
    source,manifest={},[]
    accepted=[];rejected={}
    for symbol in (*SYMBOL_UNIVERSE,*EXTRA,*RESERVES):
        if len(accepted)==width:break
        try:
            data.main((symbol,))
            chunk,receipt=data.load_campaign((symbol,),variable_funding=True)
        except (ValueError,OSError,SystemExit) as exc:
            if symbol in SYMBOL_UNIVERSE:raise
            rejected[symbol]=str(exc)
            print('DATA_EXCLUDED',symbol,str(exc),flush=True)
            continue
        for kind,series in chunk.items():source.setdefault(kind,{}).update(series)
        manifest.extend(receipt);accepted.append(symbol)
    if len(accepted)!=width:raise ValueError(f'Only {len(accepted)} validated contracts, required {width}')
    warm_end=data.epoch('2024-11-01')
    ranked=tuple(SYMBOL_UNIVERSE)+tuple(sorted(accepted[10:],key=lambda s:(-sum(b['c']*b['v'] for t,b in source['klines'][s].items() if t<warm_end),s)))
    return campaign.Tape(source,ranked),manifest,rejected,ranked

def ensemble(tape,symbols):
    out=defaultdict(list)
    for symbol in symbols:
        bars=aggregate(list(tape.trade[symbol].values()),4)
        vol=atr(bars,14)
        states={n:0 for n in HORIZONS};last=0
        for i in range(max(HORIZONS),len(bars)):
            b=bars[i];at=b['t']+4*data.HOUR
            for n in HORIZONS:
                ref=bars[i-n:i]
                if b['c']>max(x['h'] for x in ref):states[n]=1
                elif b['c']<min(x['l'] for x in ref):states[n]=-1
            votes=sum(states.values())
            side=1 if votes>=3 else -1 if votes<=-3 else 0
            if START<=at<END and side and side!=last and vol[i]:
                out[at].append(Signal(symbol,ENSEMBLE,side,2*vol[i],True))
            last=side
    for rows in out.values():rows.sort(key=lambda x:(symbols.index(x.symbol),-x.side))
    return out

class EnsembleProp(Discovery):
    def fixed_reward(self,engine):return 2.5 if engine==ENSEMBLE else super().fixed_reward(engine)
    def break_even_trigger(self,engine):return None if engine==ENSEMBLE else super().break_even_trigger(engine)
class EnsembleInstant(DiscoveryInstant):
    def fixed_reward(self,engine):return 2.5 if engine==ENSEMBLE else super().fixed_reward(engine)
    def break_even_trigger(self,engine):return None if engine==ENSEMBLE else super().break_even_trigger(engine)
class EnsemblePersonal(PersonalProxy):
    def fixed_reward(self,engine):return 3. if engine==ENSEMBLE else super().fixed_reward(engine)

def main():
    p=argparse.ArgumentParser();p.add_argument('--width',type=int,choices=(10,30),required=True);p.add_argument('--out',required=True);args=p.parse_args()
    tape,manifest,rejected,symbols=load_verified(args.width)
    base,trail=baseline(tape,symbols)
    novel=ensemble(tape,symbols)
    h4=personal_h4(tape,symbols)
    starts=tuple(range(START,END-90*DAY+1,7*DAY))
    split=data.epoch('2026-01-01')
    groups={'2025':[s for s in starts if s+90*DAY<=split],'2026':[s for s in starts if s>=split]}
    profiles=load_profiles()
    widths=(10,) if args.width==10 else (15,20,30)
    results=[]
    def persist():
        file=Path(args.out);file.parent.mkdir(parents=True,exist_ok=True)
        tmp=file.with_suffix('.tmp');tmp.write_text(json.dumps({'schema':'phase2-ensemble-screen/v1','source_manifest':manifest,'data_exclusions':rejected,'symbols':symbols,'raw_ensemble_offers':sum(map(len,novel.values())),'results':results,'limitations':'Reused historical hourly USD-M proxy, overlapping cohorts, paper-inspired adaptation, no contract or independent qualification. No repeat Instant payouts modeled.'},allow_nan=False));tmp.replace(file)
    for width in widths:
        universe=set(symbols[:width])
        for cost,slip in [('base',.0005),('adverse',.001)]:
            campaign.TAKER,campaign.SLIP=.0006,slip
            for book,raw,engines in [('cell47',base,ENGINES),('ensemble',novel,(ENSEMBLE,))]:
                offers=rows_for(raw,universe,engines)
                for firm in ('CFT_2STEP','HYRO_BYBIT_2STEP','BREAKOUT_1STEP_MANUAL'):
                    for scale in (.5,1.):
                        profile=deepcopy(profiles[firm]);profile['research_headroom']=True
                        for stage in profile['eval_targets']:
                            profile['risk_per_trade'][stage]*=scale
                            profile['evaluation_ramp']['sprint_risk'][stage]*=scale
                        for period,ss in groups.items():
                            ev=[evaluation_row(EnsembleProp,tape,offers,trail,s,profile) for s in ss]
                            summary=summarize(ev,len(profile['eval_targets']))
                            results.append(dict(mode='evaluation',book=book,width=width,cost=cost,firm=firm,scale=scale,period=period,summary=summary,cohorts=ev))
                            print('EVALUATION',firm,book,width,cost,scale,period,summary,flush=True)
                        persist()
                    profile=deepcopy(profiles[firm]);profile['research_headroom']=True;profile['payout_harvest']={'mid_month':.05,'month_end_min':.05}
                    # Same underlying entries and exits, lower funded risk.
                    fo=[]
                    for s in MONTH_STARTS:
                        if s+30*DAY>END:continue
                        x=EnsembleProp(tape,offers,trail,s,s+30*DAY,'FUNDED',profile=deepcopy(profile)).run()
                        fo.append({k:x[k] for k in ('start','balance','equity','drawdown','failure','payouts','months')})
                    results.append(dict(mode='funded',book=book,width=width,cost=cost,firm=firm,starts=len(fo),target_locks=sum(bool(x['payouts']) for x in fo),cohorts=fo))
                    print('FUNDED',firm,book,width,cost,sum(bool(x['payouts']) for x in fo),len(fo),flush=True)
                io=[]
                for s in MONTH_STARTS:
                    if s+90*DAY>END:continue
                    sim=EnsembleInstant(tape,offers,trail,s,s+90*DAY,'FUNDED',risk=.0035)
                    x=sim.run()
                    io.append(dict(start=s,days_to_review=(sim.target_at-s)/DAY if sim.target_at is not None else None,failure=x['failure'],balance=x['balance'],drawdown=x['drawdown']))
                results.append(dict(mode='instant',book=book,width=width,cost=cost,starts=len(io),target30=sum(x['days_to_review'] is not None and x['days_to_review']<=30 for x in io),target90=sum(x['days_to_review'] is not None for x in io),cohorts=io))
                persist()
            for book,raw,engine in [('H4',h4,PERSONAL_H4),('ensemble',novel,ENSEMBLE)]:
                offers=rows_for(raw,universe,(engine,))
                for period,a,b in [('2025',START,split),('2026',split,END)]:
                    sim=EnsemblePersonal(tape,offers,trail,a,b,'FUNDED',slots=2,risk=.01)
                    x=sim.run()
                    row=dict(mode='personal',book=book,width=width,cost=cost,period=period,entries=len(x['entries']),return_pct=100*(x['equity']/campaign.CAPITAL-1),drawdown_pct=100*x['drawdown'],failure=x['failure'],months=x['months'])
                    results.append(row);print('PERSONAL',book,width,cost,period,row['entries'],row['return_pct'],row['drawdown_pct'],flush=True)
                    persist()
if __name__=='__main__':main()
