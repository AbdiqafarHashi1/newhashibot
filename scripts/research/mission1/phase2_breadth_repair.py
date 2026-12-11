"""Repair only the wide-universe discovery job; keep the 10-asset job running.
Reject invalid individual extension candidates, do not synthesize funding.
Use only verified symbols and report actual breadth. Research only.
"""
from phase2_edge_discovery import *

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--out',required=True);args=ap.parse_args()
    requested=tuple(SYMBOL_UNIVERSE)+tuple(x for x in EXTRA if x!='WIFUSDT')
    data.MONTHS=tuple(m for m in data.MONTHS if m<'2026-11')
    source={k:{} for k in data.KINDS};manifest=[];accepted=[]
    excluded={'WIFUSDT':'Rejected: funding interval gap in original workflow 48771041567'}
    try:data.main(requested)
    except SystemExit:print('Initial archive retrieval incomplete; validating candidates individually',flush=True)
    for symbol in requested:
        try:
            src,receipts=data.load_campaign((symbol,),variable_funding=True)
        except (OSError,ValueError,KeyError) as exc:
            if symbol in SYMBOL_UNIVERSE:raise
            excluded[symbol]=str(exc);print('EXCLUDED',symbol,str(exc),flush=True);continue
        accepted.append(symbol);manifest.extend(receipts)
        for kind in data.KINDS:source[kind].update(src[kind])
    symbols=tuple(accepted)
    if len(symbols)<15:raise ValueError('Insufficient validated breadth')
    print('VALIDATED_UNIVERSE',len(symbols),symbols,'EXCLUSIONS',excluded,flush=True)
    tape=campaign.Tape(source,symbols)
    base,trail=baseline(tape,symbols)
    novel=new_signals(tape,symbols)
    all_offers={at:[*base.get(at,()),*novel.get(at,())] for at in sorted(set(base)|set(novel))}
    # Rank additional symbols by prior October 2024 turnover, fixed before
    # the first trading date. Core ten retained for matched comparison.
    warm_end=data.epoch('2024-11-01')
    ordered=tuple(SYMBOL_UNIVERSE)+tuple(sorted(symbols[10:],key=lambda s:-sum(b['c']*b['v'] for at,b in tape.trade[s].items() if at<warm_end)))
    starts=tuple(range(START,END-90*DAY+1,7*DAY))
    # Chronological non-overlap between development starts and later evaluation starts.
    split=data.epoch('2026-01-01')
    train=tuple(s for s in starts if s+90*DAY<=split)
    transfer=tuple(s for s in starts if s>=split)
    profiles=load_profiles()
    books={'cell47':tuple(ENGINES),**{x:(x,) for x in NEW},**{x+'_plus_cell47':(*ENGINES,x) for x in NEW}}
    books={'cell47':tuple(ENGINES)}
    widths=tuple(sorted({w for w in (15,20,len(symbols)) if w<=len(symbols)}))
    results=[]
    for width in widths:
        universe=set(ordered[:width])
        for book,engines in books.items():
            offers=rows_for(all_offers,universe,engines)
            for firm in ('CFT_2STEP','HYRO_BYBIT_2STEP','BREAKOUT_1STEP_MANUAL'):
                for tier,scale,cap in [('retained',1.,False),('headroom_75',.75,True),('headroom_50',.50,True)]:
                    profile=deepcopy(profiles[firm])
                    for stage in profile['eval_targets']:
                        profile['risk_per_trade'][stage]*=scale
                        profile['evaluation_ramp']['sprint_risk'][stage]*=scale
                    profile['research_headroom']=cap
                    for cost,slip in [('base',.0005),('adverse',.001)]:
                        campaign.TAKER,campaign.SLIP=.0006,slip
                        tr=[evaluation_row(Discovery,tape,offers,trail,s,profile) for s in train]
                        te=[evaluation_row(Discovery,tape,offers,trail,s,profile) for s in transfer]
                        r={'firm':firm,'book':book,'width':width,'symbols':sorted(universe),'tier':tier,'cost':cost,'train':summarize(tr,len(profile['eval_targets'])),'transfer':summarize(te,len(profile['eval_targets'])),'cohorts':tr+te}
                        results.append(r)
                        print('EVAL',firm,book,width,tier,cost,r['train'],r['transfer'],flush=True)
    output=Path(args.out);output.parent.mkdir(parents=True,exist_ok=True)
    output.write_text(json.dumps({'schema':'phase2-discovery/v1','source_manifest':manifest,'accepted_symbols':list(symbols),'excluded_symbols':excluded,'results':results,'raw_new_counts':dict(Counter(o.engine for g in novel.values() for o in g)),'limitations':'Development proxy; overlapping cohorts, provider parity absent, no live release. Breadth uses fixed candidate set not full market universe.'},allow_nan=False))
    # Only select nominees on training results at both friction levels.
    # Transfer is reported, never used to optimize the nomination.
    candidates=[]
    for r in results:
        if r['cost']!='base':continue
        stress=next(x for x in results if x['cost']=='adverse' and all(x[k]==r[k] for k in ('firm','book','width','tier')))
        a,b=r['train'],stress['train']
        if a['completed'] and b['completed']:
            candidates.append((min(a['completed'],b['completed']),min(a['by_day']['30'],b['by_day']['30']),r,stress))
    nominees=[]
    for firm in ('CFT_2STEP','HYRO_BYBIT_2STEP','BREAKOUT_1STEP_MANUAL'):
        subset=[x for x in candidates if x[2]['firm']==firm]
        if not subset:continue
        _,_,r,stress=max(subset,key=lambda x:(x[0],x[1]))
        offers=rows_for(all_offers,set(r['symbols']),books[r['book']])
        for cost,slip in [('base',.0005),('adverse',.001)]:
            campaign.TAKER,campaign.SLIP=.0006,slip
            profile=deepcopy(profiles[firm]);profile['payout_harvest']={'mid_month':.05,'month_end_min':.05}
            fo=[funded_candidate(tape,offers,trail,s,min(s+30*DAY,END),profile) for s in MONTH_STARTS if s+30*DAY<=END]
            row={'firm':firm,'book':r['book'],'width':r['width'],'tier':r['tier'],'cost':cost,'monthly_starts':len(fo),'with_modeled_withdrawal':sum(bool(x['payouts']) for x in fo),'cohorts':fo,'note':'Same entry and exit identity, separate funded risk wrapper.'}
            nominees.append(row);print('FUNDED_NOMINEE',firm,r['book'],r['width'],cost,row['with_modeled_withdrawal'],len(fo),flush=True)
    output.with_name(output.stem+'-funded.json').write_text(json.dumps(nominees,allow_nan=False))
    instant=[]
    for book,engines in books.items():
        offers=rows_for(all_offers,set(ordered),engines)
        for cost,slip in [('base',.0005),('adverse',.001)]:
            campaign.TAKER,campaign.SLIP=.0006,slip
            cohort=[]
            for start in MONTH_STARTS:
                if start+90*DAY>END:continue
                sim=DiscoveryInstant(tape,offers,trail,start,start+90*DAY,'FUNDED',risk=.0035)
                x=sim.run()
                cohort.append({'start':start,'days_to_review':(sim.target_at-start)/DAY if sim.target_at is not None else None,'failure':x['failure'],'balance':x['balance'],'drawdown':x['drawdown'],'qualifying_days':len(sim.qualifying_days)})
            row={'book':book,'cost':cost,'width':len(symbols),'starts':len(cohort),'by30':sum(x['days_to_review'] is not None and x['days_to_review']<=30 for x in cohort),'by90':sum(x['days_to_review'] is not None for x in cohort),'cohorts':cohort}
            instant.append(row);print('INSTANT',book,cost,len(symbols),row['by30'],row['by90'],row['starts'],flush=True)
    output.with_name(output.stem+'-instant.json').write_text(json.dumps(instant,allow_nan=False))
    personal=personal_screen(tape,novel,trail,ordered,widths)
    output.with_name(output.stem+'-personal.json').write_text(json.dumps({'results':personal,'limitations':'Hourly-marked research proxy; H4 stop relative to fill, not exact 15m release parity. No mixed product, no provider execution.'},allow_nan=False))

if __name__=='__main__':main()
