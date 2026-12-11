"""Focused Phase 2 recovery, historical research only.
No commercial release, no credentials, no actual trading or payout requests.
"""
import argparse,json
from copy import deepcopy
from collections import Counter
from pathlib import Path
from statistics import median
import crypto_prop_2step_campaign as campaign
import crypto_prop_2step_data as data
from crypto_prop_ten_coin import SYMBOL_UNIVERSE,ENGINES,DAY
from crypto_prop_profiles import load_profiles
from phase2_edge_discovery import Discovery,DiscoveryInstant,baseline,new_signals,rows_for,NEW
from phase2_provider_cohort_screen import START,END,MONTH_STARTS

# Keep the same portfolios and archive, compare a bounded account policy,
# rather than discover another correlated indicator.
class Adaptive(Discovery):
    def risk_fraction(self,equity):
        base=super().risk_fraction(equity)
        if self.stage=='FUNDED' or not self.profile.get('target_aware'):return base
        cap=campaign.CAPITAL
        pnl=equity/cap-1
        target=self.profile['eval_targets'][self.stage]
        remaining=max(0.,target-(self.balance/cap-1))
        # Defend the account after losses; reduce risk when the remaining
        # booked target is small. Never exceed baseline authorized stop risk.
        defense=max(.35,min(1.,1+pnl/.065)) if pnl<0 else 1.
        target_cap=max(.0015,remaining/1.35)
        return min(base*defense,target_cap)

def result_row(tape,offers,trail,start,end,profile,cls=Adaptive,stage='PHASE_1'):
    x=cls(tape,offers,trail,start,end,stage,profile=deepcopy(profile)).run()
    need=len(profile['eval_targets'])
    passed=len(x['phases'])==need
    return {'start':start,'end':end,'days_to_pass':(x['phases'][-1]['passed_at']-start)/DAY if passed else None,
            'failure':x['failure'],'failure_at':x['failure_at'],'drawdown':x['drawdown'],
            'balance':x['balance'],'equity':x['equity'],'payouts':x['payouts'],'months':x['months'],
            'entries':len(x['entries']),'counters':x['counters']}
def score(rows):
    times=[r['days_to_pass'] for r in rows if r['days_to_pass'] is not None]
    return {'starts':len(rows),'passed':len(times),'by30':sum(t<=30 for t in times),
            'by90':sum(t<=90 for t in times),'by180':sum(t<=180 for t in times),
            'median':median(times) if times else None,
            'failed_without_pass':dict(Counter(r['failure'] for r in rows if r['failure'] and r['days_to_pass'] is None)),
            'censored_without_pass':sum(not r['failure'] and r['days_to_pass'] is None for r in rows)}
def funded_summary(r):
    p=r['payouts']
    return {'withdrawal_count':len(p),'gross_modeled':sum(x['gross'] for x in p),
            'failure':r['failure'],'drawdown':r['drawdown'],'ending_equity':r['equity']}
def main():
    ap=argparse.ArgumentParser();ap.add_argument('--out',required=True);args=ap.parse_args()
    data.MONTHS=tuple(m for m in data.MONTHS if m<'2026-11')
    data.main(SYMBOL_UNIVERSE)
    source,manifest=data.load_campaign(SYMBOL_UNIVERSE,variable_funding=True)
    tape=campaign.Tape(source,SYMBOL_UNIVERSE)
    original,trail=baseline(tape,SYMBOL_UNIVERSE)
    novel=new_signals(tape,SYMBOL_UNIVERSE)
    combined={at:[*original.get(at,()),*novel.get(at,())] for at in sorted(set(original)|set(novel))}
    profiles=load_profiles()
    results=[]
    def persist():
        p=Path(args.out);p.parent.mkdir(parents=True,exist_ok=True)
        tmp=p.with_suffix('.tmp');tmp.write_text(json.dumps(dict(schema='phase2-focused-recovery/v1',results=results,source_manifest=manifest,limitations='Historical overlapping cohorts; modeled funding and provider profiles; no native provider execution, contract parity or actual payouts.'),allow_nan=False));tmp.replace(p)
    for cost,slip in [('base',.0005),('adverse',.001)]:
        campaign.TAKER,campaign.SLIP=.0006,slip
        for firm in ('CFT_2STEP','HYRO_BYBIT_2STEP'):
            books={'cell47':original}
            if firm=='HYRO_BYBIT_2STEP':books['session_plus_cell47']=rows_for(combined,set(SYMBOL_UNIVERSE),(*ENGINES,NEW[0]))
            for book,offers in books.items():
                for adaptive in (False,True):
                    profile=deepcopy(profiles[firm])
                    profile['research_headroom']=adaptive;profile['target_aware']=adaptive
                    # Both policies have identical 180-day observation windows.
                    # The 90-day pass count remains visible, so longer waiting
                    # cannot masquerade as a faster challenge.
                    starts=tuple(range(START,END-180*DAY+1,7*DAY))
                    rows=[result_row(tape,offers,trail,s,s+180*DAY,profile) for s in starts]
                    r=dict(mode='evaluation',firm=firm,book=book,adaptive=adaptive,cost=cost,summary=score(rows),cohorts=rows)
                    results.append(r);print('RECOVERY_EVAL',firm,book,adaptive,cost,r['summary'],flush=True);persist()
                for label,mid,month_end in [('protected',.04,.02),('two_pct',.02,.02),('three_pct',.03,.02)]:
                    profile=deepcopy(profiles[firm]);profile['research_headroom']=True
                    profile['payout_harvest']={'mid_month':mid,'month_end_min':month_end}
                    r=result_row(tape,offers,trail,START,END,profile,stage='FUNDED')
                    row=dict(mode='funded',firm=firm,book=book,policy=label,cost=cost,summary=funded_summary(r),continuous=r)
                    results.append(row);print('RECOVERY_FUNDED',firm,book,label,cost,row['summary'],flush=True);persist()
        # Instant remains first-cycle only: don't fabricate payout debit or authorization.
        for book,offers in [('cell47',original),('session_plus_cell47',rows_for(combined,set(SYMBOL_UNIVERSE),(*ENGINES,NEW[0])))]:
            for risk in (.0035,.005):
                cohorts=[]
                for start in MONTH_STARTS:
                    if start+90*DAY>END:continue
                    sim=DiscoveryInstant(tape,offers,trail,start,start+90*DAY,'FUNDED',risk=risk)
                    x=sim.run()
                    cohorts.append(dict(start=start,days_to_review=(sim.target_at-start)/DAY if sim.target_at is not None else None,failure=x['failure'],drawdown=x['drawdown'],balance=x['balance'],qualifying_days=len(sim.qualifying_days)))
                times=[x['days_to_review'] for x in cohorts if x['days_to_review'] is not None]
                row=dict(mode='instant',book=book,risk=risk,cost=cost,starts=len(cohorts),by30=sum(t<=30 for t in times),by90=len(times),failures=dict(Counter(x['failure'] for x in cohorts if x['failure'])),cohorts=cohorts)
                results.append(row);print('RECOVERY_INSTANT',book,risk,cost,row['by30'],row['by90'],row['starts'],row['failures'],flush=True);persist()
if __name__=='__main__':main()
