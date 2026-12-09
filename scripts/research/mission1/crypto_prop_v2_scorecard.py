"""Build lifecycle, position and attribution evidence from measured receipts."""
from argparse import ArgumentParser
from collections import Counter, defaultdict
import csv
import gzip
from hashlib import sha256
from itertools import combinations
import json
from math import sqrt
from pathlib import Path
from random import Random
from statistics import mean, median, quantiles

from crypto_prop_2step_campaign import CAPITAL, DAY, iso
from crypto_prop_v2_refined import LEVELS, MILESTONES, NEAR


def read(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def ratio(a,b):
    return a/b if b else None


def durations(rows):
    return dict(count=len(rows),mean=mean(rows) if rows else None,median=median(rows) if rows else None)


def position_metrics(rows):
    gains = [x['net'] for x in rows if x['net']>1e-7]
    losses = [x['net'] for x in rows if x['net'] < -1e-7]
    streak = max_streak = 0
    for x in sorted(rows,key=lambda x:x['closed']):
        streak = streak+1 if x['net'] < -1e-7 else 0
        max_streak = max(max_streak,streak)
    return dict(positions=len(rows),win_rate=ratio(len(gains),len(rows)),avg_win=mean(gains) if gains else None,
                avg_loss=mean(losses) if losses else None,net_pnl=sum(x['net'] for x in rows),
                net_r=mean(x['net']/(x['distance']*x['quantity']) for x in rows) if rows else None,
                profit_factor=ratio(sum(gains),-sum(losses)),
                friction_net_of_funding=sum(x['gross']-x['net'] for x in rows),
                hold_hours=mean((x['closed']-x['opened'])/3600 for x in rows) if rows else None,
                loss_streak_in_ordered_group=max_streak,
                mean_mfe=mean(x['mfe'] for x in rows) if rows else None,
                mean_mae=mean(x['mae'] for x in rows) if rows else None)


def excursion_metrics(rows):
    out = {}
    for r in MILESTONES:
        milestone = [p for p in rows if p['mfe']>=r-1e-7]
        outcomes = Counter()
        for p in milestone:
            unit = p['quantity']*p['distance']
            net_r = p['net']/unit
            outcomes['touches'] += 1
            outcomes['target'] += int(p['reason']=='TARGET' or p.get('runner_target',False))
            kind = 'profit' if net_r>.01 else 'breakeven' if net_r>=-.01 else 'partial_loss' if net_r>-.95 else 'full_loss'
            outcomes[kind] += 1
        outcomes['adverse_touches'] = sum(p['mae']<=-r+1e-7 for p in rows)
        out[str(r)] = dict(outcomes)
    return out


def by_position(cases, group='all', excursions=False):
    groups = defaultdict(list)
    for case in cases:
        rows = [p for p in case['v2_audit']['positions']
                if group=='all' or (group=='funded')==(p['stage']=='FUNDED')]
        runner = {(t['symbol'],t['opened']) for t in case['trades']
                  if t['reason'] in ('TP1_HALF','RESEARCH_TP1_PARTIAL')}
        for row in rows:
            p = {**row,'runner_target':(row['symbol'],row['opened']) in runner}
            groups['portfolio'].append(p)
            for key in ('stage','engine','symbol','side','regime','risk_tier'):
                if key in p:
                    groups[f'{key}:{p[key]}'].append(p)
            groups[f"stage-engine:{p['stage']}:{p['engine']}"].append(p)
            if excursions:
                groups['joint:'+':'.join(str(p.get(k,'unobserved')) for k in (
                    'stage','engine','symbol','side','regime','risk_tier'))].append(p)
    return {k:{**position_metrics(rows), **({'excursions':excursion_metrics(rows)} if excursions else {})}
            for k,rows in groups.items()}


def cohorts(bundle):
    out=[]
    for c in bundle['evaluation']:
        phases=c['phases']
        first=c['payouts'][0] if c['payouts'] else None
        completed=len(phases)==2
        out.append(dict(start=iso(c['start']), phase1=iso(phases[0]['passed_at']) if phases else None,
                        phase2=iso(phases[1]['passed_at']) if completed else None,
                        days=(phases[1]['passed_at']-c['start'])/DAY if completed else None,
                        first_payout=iso(first['at']) if first else None,
                        from_purchase_days=(first['at']-c['start'])/DAY if first else None,
                        from_funding_days=(first['at']-phases[1]['passed_at'])/DAY if first and completed else None,
                        first_cash80=first['cash80'] if first else None,
                        total_cash80=sum(p['cash80'] for p in c['payouts']), payout_count=len(c['payouts']),
                        failure=c['failure'],failure_at=iso(c['failure_at'])))
    return out


def months(case):
    result=[]
    for key, ledger in case['months'].items():
        p=[x for x in case['payouts'] if x['month']==key]
        marks=case['v2_audit']['funded_months'].get(key,{})
        if not marks:
            continue
        detail=case.get('detail',{}).get('months',{}).get(key,{})
        debit=sum(x['gross'] for x in p)
        result.append(dict(month=key,**ledger,**marks,**detail,
                           peak_thresholds=[x for x in LEVELS if marks['peak']>=x],
                           payout_count=len(p),cash80=sum(x['cash80'] for x in p),
                           cash90=sum(x['cash90'] for x in p),
                           payout_triggers=[x['trigger'] for x in p], eligible_under_policy=bool(p),
                           internal_cushion=ledger['ending_equity']-22875. if 'ending_equity' in ledger else None,
                           provider_cushion=ledger['ending_equity']-22500. if 'ending_equity' in ledger else None,
                           modeled_debit=debit))
    return result


def comparison(name,bundle):
    inp=bundle['summary']
    o=inp['overall']
    rows=cohorts(bundle)
    complete=[r['days'] for r in rows if r['days'] is not None]
    paying=[r for r in rows if r['first_payout']]
    continuous=bundle['continuous']
    ps=continuous['payouts']
    cash80=sum(p['cash80'] for p in ps)
    cash90=sum(p['cash90'] for p in ps)
    def seen(key):
        observed=[r[key] for r in continuous.get('detail',{}).get('months',{}).values() if key in r]
        return (max(observed) if key.startswith('max') else min(observed)) if observed else None
    portfolio=by_position([continuous]).get('portfolio',{})
    costs={k:sum(t[k] for t in continuous['trades']) for k in ('fees','slippage','funding')}
    return dict(variant=name,phase1=o['phase1'],phase2_conditional=ratio(o['full'],o['phase1']),
                full=o['full'],starts=o['starts'],duration=durations(complete),
                by_day={str(d):sum(x<=d for x in complete) for d in (15,30,60,90)},
                first_payouts=len(paying),converted=ratio(len(paying),o['full']),
                purchase_to_payout=durations([r['from_purchase_days'] for r in paying]),
                funded_to_payout=durations([r['from_funding_days'] for r in paying]),
                standalone_months=inp['standalone_months_paid'], standalone_count=len(bundle['funded']),
                continuous_months=inp['continuous_paid_months'], continuous_count=len(continuous['months']),
                payout_interval=durations([(b['at']-a['at'])/DAY for a,b in zip(ps,ps[1:])]),
                cash80=cash80,cash90=cash90,equity=continuous['equity'],
                equity_plus_cash80=continuous['equity']+cash80,
                min_equity=continuous['min_equity'], max_observed_equity=seen('max_mark'),
                marked_drawdown=continuous['drawdown'], prepass_firm_breaches=inp['prepass_firm_breaches'],
                postpass_firm_breaches=o['firm_breaches'], postpass_guard_stops=o['guard_stops'],
                continuous_failure=continuous['failure'], year_2025=inp['2025'], year_2026=inp['2026'],
                continuous_positions=portfolio, continuous_costs=costs)


def near_misses(control):
    out=[]
    for case in control['evaluation']:
        stage=case['stage']
        if stage=='FUNDED':
            continue
        summary=case['detail']['stages'][stage]
        target=(.08 if stage=='PHASE_1' else .05)*CAPITAL
        later=[p for p in case['v2_audit']['positions'] if p['stage']==stage and p['closed']>summary['peak_at']]
        contributors=Counter()
        for p in later:
            if p['net']<0:
                contributors[p['engine']+':'+p['symbol']] += p['net']
        gap=CAPITAL+target-summary['liquidation_peak']
        out.append(dict(start=iso(case['start']),stage=stage,failure=case['failure'],
                        gap_cash=gap,gap_pct=gap/CAPITAL,peak=summary,
                        after_peak_candidate_offers=summary['opportunities']-summary.get('offers_at_peak',0),
                        after_peak_admitted=sum(e['stage']==stage and e['at']>=summary['peak_at'] for e in case['entries']),
                        losses_after_peak=dict(contributors)))
    return dict(cases=out,threshold_counts={str(x):sum(r['gap_pct']<=x+1e-7 for r in out) for x in NEAR})


def replaced_entries(before,after):
    def keys(case):
        out=defaultdict(list)
        for e in case['entries']:
            if e['stage']!='FUNDED':
                out[e['at']].append((e['stage'],e['engine'],e['symbol'],e['side']))
        return out
    results=[]
    changes=Counter()
    for a,b in zip(before,after):
        ka,kb=keys(a),keys(b)
        divergence=next((t for t in sorted(ka.keys()|kb.keys()) if set(ka[t])!=set(kb[t])),None)
        if divergence is None:
            continue
        removed=set(ka[divergence])-set(kb[divergence])
        added=set(kb[divergence])-set(ka[divergence])
        for r in sorted(removed):
            for s in sorted(added):
                changes[f'{r[1]} -> {s[1]}']+=1
        def subsequent(case,positions):
            return [p for p in case['v2_audit']['positions']
                    if p['opened']==divergence and (p['stage'],p['engine'],p['symbol'],p['side']) in positions]
        results.append(dict(start=iso(a['start']),first_different_admission=iso(divergence),
                            v1_only_admitted=sorted(removed),rank_only_admitted=sorted(added),
                            v1_positions=subsequent(a,removed),rank_positions=subsequent(b,added)))
    return dict(by_engine=dict(changes),cohorts=results)


def economics(bundle):
    rows=cohorts(bundle)
    cash=[r['total_cash80'] for r in rows]
    first=[r['first_cash80'] or 0. for r in rows]
    continuous=months(bundle['continuous'])
    sensitivity=[]
    for size in (10000,25000,50000,100000):
        mult=size/CAPITAL
        sensitivity.append(dict(size=size, expected_attempt_cash80=mean(cash)*mult,
                                expected_first_cash80=mean(first)*mult,
                                probability_at_least_one_payout=mean(x>0 for x in first),
                                initial_and_one_replacement={str(f):2*f*size for f in (.005,.01,.015,.02)},
                                fee_grid=[dict(fee_pct=f,fee=size*f,net_mean80=(mean(cash)*mult-size*f),
                                               net_mean90=mean(cash)*mult*1.125-size*f*1.2,
                                               attempt_first_payout_covers_fee=sum(x*mult>=size*f for x in first)/len(first),
                                               attempt_any_payouts_cover_fee=sum(x*mult>=size*f for x in cash)/len(cash))
                                          for f in (.005,.01,.015,.02)],
                                continuous_23mo_cash80=sum(m['cash80'] for m in continuous)*mult,
                                internal_cushion_at_trough=(bundle['continuous']['min_equity']-22875)*mult))
    return sensitivity


def temporal_cash(bundle):
    # Calendar blocks preserve nearby dependence. This is variation in
    # observed cash flow, not a replay of investor capital or trade paths.
    values=[r['cash80'] for r in months(bundle['continuous'])]
    rng=Random(47)
    draws=[]
    for _ in range(2000):
        a,b=(rng.randrange(len(values)) for _ in range(2))
        draws.append(sum(values[(s+i)%len(values)] for s in (a,b) for i in range(6)))
    q=quantiles(draws,n=10)
    accounts=[c for c in bundle['evaluation'] if len(c['phases'])==2]
    overlap=[]
    for a,b in combinations(accounts,2):
        first=max(iso(a['phases'][-1]['passed_at'])[:7],iso(b['phases'][-1]['passed_at'])[:7])
        aa,bb=({r['month']:r for r in months(c)} for c in (a,b))
        common=sorted(k for k in aa.keys()&bb.keys() if k>first)
        if len(common)<3:
            continue
        x,y=([r[m]['cash80'] for m in common] for r in (aa,bb))
        dx,dy=([v-mean(s) for v in s] for s in (x,y))
        corr=ratio(sum(v*w for v,w in zip(dx,dy)),sqrt(sum(v*v for v in dx)*sum(w*w for w in dy)))
        overlap.append(dict(a=iso(a['start']),b=iso(b['start']),months=len(common),
                            any_pays=sum(v+w>0 for v,w in zip(x,y)),
                            both_pay=sum(v>0 and w>0 for v,w in zip(x,y)),cash_correlation=corr,
                            both_lose_count=sum(aa[m].get('trading_net',0)<0 and bb[m].get('trading_net',0)<0 for m in common)))
    return dict(cash_12mo_circular_six_month_blocks=dict(p10=q[0],median=median(draws),p90=q[8]),pairs=overlap)


def money(x):
    return f'{x:,.2f}' if x is not None else '—'


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    args=parser.parse_args()
    path=args.directory
    names=('initial','refinement','iteration2','shortlist','fresh','stress','stress-ablations')
    receipts={name:read(path/f'{name}-receipt.json.gz') for name in names}
    original,refined,frozen=(receipts[x]['results'] for x in ('initial','refinement','shortlist'))
    primary=[
        ('V1 Control',frozen['V1']), ('Initial Evaluation V2',original['Eval_V2']),
        ('Initial Funded V2',original['Funded_V2']), ('Initial Combined V2',original['Combined_V2']),
        ('Refined Evaluation, 72h C1 exit',frozen['E-phase1-stalled-c1']),
        ('Refined Funded, checked rolling',frozen['F-roll-checked']),
        ('Refined hybrid, 72h C1 + rolling',frozen['Hybrid-stall-roll']),
        ('V1, payout waiting sensitivity',frozen['V1-eligibility']),
        ('Rolling, payout waiting sensitivity',frozen['F-roll-eligibility']),
    ]
    rows=[comparison(k,v) for k,v in primary]
    audits={label:{'cohorts':cohorts(b),'continuous_months':months(b['continuous']),
                  'standalone_months':[m for c in b['funded'] for m in months(c)],
                  'position_attribution':{scope:by_position(cases,group)
                      for scope,cases,group in [('evaluation',b['evaluation'],'evaluation'),
                                                ('postpass',b['evaluation'],'funded'),
                                                ('standalone',b['funded'],'funded'),
                                                ('continuous',[b['continuous']],'funded')]}}
            for label,b in primary}
    control=frozen['V1']
    out=dict(comparison=rows,audits=audits,near_misses=near_misses(control),
             baseline_excursions={scope:by_position(cases,group,True)
                         for scope,cases,group in [('evaluation',control['evaluation'],'evaluation'),
                                                   ('postpass',control['evaluation'],'funded'),
                                                   ('standalone',control['funded'],'funded'),
                                                   ('continuous',[control['continuous']],'funded')]},
             slot_audit=dict(initial_rank_vs_v1=replaced_entries(original['V1']['evaluation'],original['E1']['evaluation']),
                             evaluation=original['V1']['audit']['slot_contention'],
                             global_multi_offer_bars=receipts['initial']['unique_gated_market_bars_with_multiple_offers'],
                             v1_sequential_block_reasons=[row for case in control['evaluation'] for row in case['detail']['slots']]),
             validations={name:[comparison(k,b) for k,b in receipts[name]['results'].items()]
                          for name in ('fresh','stress','stress-ablations')},
             economics={name:economics(b) for name,b in (('V1',control),('V1-waiting',frozen['V1-eligibility']),
                                                        ('F-roll',frozen['F-roll-checked']),('F-roll-waiting',frozen['F-roll-eligibility']))},
             calendar_dependence={name:temporal_cash(b) for name,b in (('V1',control),('F-roll',frozen['F-roll-checked']))},
             evaluated={name:{n:dict(policy=b.get('policy',b.get('flags')),summary=b['summary'],
                                    qualification=b['qualification']) for n,b in rec['results'].items()}
                        for name,rec in receipts.items()},
             hashes={name:sha256((path/f'{name}-receipt.json.gz').read_bytes()).hexdigest() for name in names})
    (path/'scorecard.json.gz').write_bytes(gzip.compress(json.dumps(out,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    for fname, key in (('challenge-cohorts','cohorts'),('monthly-continuous','continuous_months'),('monthly-standalone','standalone_months')):
        data=[dict(variant=n,**r) for n,a in audits.items() for r in a[key]]
        with (path/f'{fname}.csv').open('w',newline='') as file:
            writer=csv.DictWriter(file,fieldnames=list(dict.fromkeys(k for r in data for k in r)),lineterminator='\n')
            writer.writeheader()
            writer.writerows(data)
    lines=['# Cell 47 lifecycle comparison','',
           'Cash and trading returns are simulated. Marked drawdown uses sampled marks and the replay’s conservative adverse bounds.',
           'Pass-duration and payout-delay medians are conditional on an observed pass or payout. A dash means the receipt lacks that observation.', '',
           '| Variant | P1 | P2 given P1 | Full | Median days | Mean days | By 15 / 30 / 60 / 90 days | Paid paths | Purchase to cash, median d | Funded to cash, median d |',
           '|---|---:|---:|---:|---:|---:|---|---:|---:|---:|']
    for r in rows:
        by=' / '.join(str(v) for v in r['by_day'].values())
        lines.append(f"| {r['variant']} | {r['phase1']}/{r['starts']} | {r['full']}/{r['phase1']} | {r['full']}/{r['starts']} | {money(r['duration']['median'])} | {money(r['duration']['mean'])} | {by} | {r['first_payouts']}/{r['full']} | {money(r['purchase_to_payout']['median'])} | {money(r['funded_to_payout']['median'])} |")
    lines+=['','| Variant | Standalone paid | Continuous paid | Mean payout gap, days | Cash 80% | Cash 90% | End equity | Cash 80% + equity | Min equity | Peak mark | DD | Firm pre / post | Post-pass guards | Continuous stop |',
            '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---|']
    for r in rows:
        lines.append(f"| {r['variant']} | {r['standalone_months']}/{r['standalone_count']} | {r['continuous_months']} | {money(r['payout_interval']['mean'])} | {money(r['cash80'])} | {money(r['cash90'])} | {money(r['equity'])} | {money(r['equity_plus_cash80'])} | {money(r['min_equity'])} | {money(r['max_observed_equity'])} | {r['marked_drawdown']:.2%} | {r['prepass_firm_breaches']} / {r['postpass_firm_breaches']} | {r['postpass_guard_stops']} | {r['continuous_failure'] or 'Survived'} |")
    lines+=['','| Variant | Continuous closed positions | Win rate | Mean win | Mean loss | Net R per position | Profit factor | Fees | Slippage | Net funding | 2025 | 2026 |',
            '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
    for r in rows:
        p,c=r['continuous_positions'],r['continuous_costs']
        lines.append(f"| {r['variant']} | {p['positions']} | {p['win_rate']:.2%} | {money(p['avg_win'])} | {money(p['avg_loss'])} | {p['net_r']:.4f} | {money(p['profit_factor'])} | {money(c['fees'])} | {money(c['slippage'])} | {money(c['funding'])} | {r['year_2025']['full']}/12 | {r['year_2026']['full']}/8 |")
    for category,title in [('fresh','Frozen 2024 comparison'),('stress','Combined execution stress'),('stress-ablations','Individual stress ablations')]:
        lines+=['',f'## {title}','','| Variant | Passes | Paying paths | Standalone months | Continuous months | Continuous cash 80% | End equity | Continuous stop |',
                '|---|---:|---:|---:|---:|---:|---:|---|']
        for r in out['validations'][category]:
            lines.append(f"| {r['variant']} | {r['full']}/{r['starts']} | {r['first_payouts']}/{r['full']} | {r['standalone_months']}/{r['standalone_count']} | {r['continuous_months']} | {money(r['cash80'])} | {money(r['equity'])} | {r['continuous_failure'] or 'Survived'} |")
    (path/'SCORECARD.md').write_text('\n'.join(lines)+'\n')


if __name__=='__main__':
    main()
