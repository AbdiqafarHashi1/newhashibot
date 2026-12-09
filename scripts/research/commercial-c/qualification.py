"""Product scorecard. Actual delivery fields require a connected receipt."""
from collections import Counter
from itertools import combinations
import gzip
import json
import numpy as np
import pandas as pd

from market import Panel, PERIODS, SYMBOLS, TARGETS, asset
from paper import stats
from portfolio import select_events
from quotes import OUT, HERE, atomic_json, checksum
from score import freq, block_uncertainty, capital
from study import fingerprint
from pick import discovery


def load(name):
    with gzip.open(OUT/(name+".json.gz")) as f:
        return json.load(f)


def dimension(events,key):
    return {v:dict(selected=sum(e[key]==v for e in events),
                   five_minute=stats([e["outcomes"]["5"] for e in events if e[key]==v]))
            for v in sorted({e[key] for e in events})}


def main():
    PERIODS["july"]=(["2026-07"],"2026-07-06","2026-08-01")
    report={}
    ordered_days=[]
    pooled={k:[] for k in ("combined","gold","fx","silver")}
    configs={fingerprint(c)[:12]:c for c in json.loads((OUT/"frozen.json").read_text())}
    for period in PERIODS:
        panel=Panel(period)
        ledger=load("events-"+period)
        by_id={e["identity"]:e for e in ledger["events"]}
        ticks=load("ticks-"+period) if period in ("review","transfer","july") else None
        if ticks:
            for id_,outcome in ticks["outcomes"].items():
                by_id[id_]["outcomes"]=outcome
        selected=[by_id[i] for i in ledger["selected"]]
        def arm(rows,k):
            filled=[e for e in rows if "net_r" in e["outcomes"][k]]
            outcomes=[e["outcomes"][k] for e in rows]
            done=[e["outcomes"][k] for e in filled]
            def quantiles(values):
                return np.quantile(values,[.1,.5,.9]).tolist() if len(values) else None
            primary=sum(o["state"]=="target" for o in done)
            return dict(**stats(outcomes), fill_frequency=freq(panel.daily,filled),
                missed_pct=100*sum("net_r" not in o and not o["state"].startswith("unresolved") for o in outcomes)/len(rows) if rows else None,
                unresolved=sum(o["state"].startswith("unresolved") for o in outcomes),
                primary_target_touches=primary,primary_touch_rate=primary/len(done) if done else None,secondary_target=None,
                p10_p50_p90={key:quantiles([o[key] for o in done]) for key in
                    ("deviation_r","effective_rr","holding_min","mfe_r_bound","mae_r_bound","to_mfe_min","giveback_r_bound")},
                ordered_hits_before_original_stop={str(t):sum(str(t) in o["target_minutes_before_original_stop"] for o in done) for t in TARGETS},
                target_holding_minutes=quantiles([o["holding_min"] for o in done if o["state"]=="target"]),
                stop_holding_minutes=quantiles([o["holding_min"] for o in done if o["state"]=="stop"]),
                spread_in_r=quantiles([e["outcomes"][k]["spread"]/e["risk"] for e in filled]),
                financing_charged_fills=sum(o["financing_quote"]>0 for o in done),
                mean_holding_minutes=float(np.mean([e["outcomes"][k]["holding_min"] for e in filled])) if filled else None,
                mean_effective_rr=float(np.mean([e["outcomes"][k]["effective_rr"] for e in filled])) if filled else None)
        daily=[]
        for day in panel.daily:
            rows=[e for e in selected if e["day"]==day]
            r=stats([e["outcomes"]["5"] for e in rows])
            daily.append(dict(day=day,selected=len(rows),fills=r["completed"],wins=r["wins"],net_r=r["net_r"]))
        per_symbol={}
        for s in SYMBOLS:
            f=panel.features(s,15)
            f=f[(f.index>=panel.start)&(f.index<panel.end)&f.london.between(420,1019)&(f.weekday<5)].dropna(subset="atr")
            spread=(f.ask_close-f.close)/f.close*10000
            per_symbol[s]=dict(m15_closes=len(f),median_spread_bps=float(spread.median()),p95_spread_bps=float(spread.quantile(.95)),
                median_atr_bps=float((f.atr/f.close*10000).median()),median_ticks_per_15m=float(f.ticks.median()),
                incomplete_days=[d for d,n in panel.coverage[s].items() if n<120], selected=sum(e["symbol"]==s for e in selected))
        ret=pd.concat([panel.bars(s,15).close.pct_change(fill_method=None).rename(s) for s in ("XAUUSD","XAGUSD")],axis=1)
        ret=ret[(ret.index>=panel.start)&(ret.index<panel.end)].dropna()
        currencies=Counter()
        for e in selected:
            currencies[e["symbol"][:3]+("+" if e["side"]==1 else "-")]+=1
            currencies[e["symbol"][3:]+("-" if e["side"]==1 else "+")]+=1
        events=ledger["events"]
        phases={k:arm(selected,k) for k in selected[0]["outcomes"]}
        available={d for d in panel.daily if all(panel.coverage[s][d]==120 for s in SYMBOLS if asset(s)!="silver")}
        filled_complete=[e for e in selected if e["day"] in available and "net_r" in e["outcomes"]["5"]]
        scopes={}
        if ticks:
            ordered_days.extend(panel.daily)
            pooled["combined"].extend(selected)
        for scope in ("fx","gold","silver"):
            rows,_=select_events([e for e in events if asset(e["symbol"])==scope])
            scopes[scope]=arm(rows,"5")
            if ticks:
                pooled[scope].extend(rows)
        individual={}
        for k in configs:
            rows,_=select_events([e for e in events if e["key"]==k])
            without,_=select_events([e for e in events if e["key"]!=k])
            individual[k]=dict(standalone=arm(rows,"5"), all_confirmed=arm([e for e in events if e["key"]==k],"5"),
                standalone_selected=freq(panel.daily,rows),
                standalone_delay={a:arm(rows,a) for a in ("0","15","5_stress","15_stress")},
                standalone_sessions=dimension(rows,"session"),standalone_regimes=dimension(rows,"regime"),
                standalone_symbols=dimension(rows,"symbol"),
                incremental_grouped_count=len(selected)-len(without),
                incremental_r=phases["5"]["net_r"]-stats([e["outcomes"]["5"] for e in without])["net_r"])
        bls=[]
        if period in ("selection","review"):
            dates={"selection":("2026-09-04","2026-09-10","2026-09-11"),"review":("2026-10-02","2026-10-14","2026-10-15")}[period]
            for d in dates:
                stamp=pd.Timestamp(d+" 08:30",tz="America/New_York").value/60000000000
                if panel.start<=stamp<panel.end:
                    bls.append(dict(date=d,confirmed=sum(abs(e["at"]-stamp)<=30 for e in events),
                                    selected=sum(abs(e["at"]-stamp)<=30 for e in selected)))
        report[period]=dict(execution="ordered Exness ticks" if ticks else "bid/ask minute envelope, stop first",
            all_eligible_weekdays=len(panel.daily),incomplete_core_days=sorted(set(panel.daily)-available),
            selected_frequency=freq(panel.daily,selected), five_minute_frequency_complete=freq(sorted(available),filled_complete),
            by_symbol=per_symbol, by_instrument=dimension(selected,"symbol"),by_session=dimension(selected,"session"),by_regime=dimension(selected,"regime"),
            by_strategy=dimension(selected,"key"),by_side=dimension(selected,"side"),directional_currency_counts=currencies,
            gold_silver_return_correlation=float(ret.corr().iloc[0,1]),synchronized_m15_return_pairs=len(ret),
            raw_watches_confirmed=load("score-"+period)["funnel_before_grouping"], reference_events=len(events),
            selected=len(selected),selected_by_15m_boundary=sum(e["at"]%15==0 for e in selected),
            selected_by_hour_boundary=sum(e["at"]%60==0 for e in selected),
            publishable_research_release=0,queued_research_release=0,live_historical_deliveries=None,
            chronological_days=daily,scenarios=phases,individual=individual,by_asset=scopes,
            five_minute_block_95pct=block_uncertainty(panel.daily,selected),
            without_best_day=phases["5"]["net_r"]-max(d["net_r"] for d in daily),
            b_l_s_release_overlap=bls,
            account_ladder=[capital(selected,v,risk,len({d[:7] for d in panel.daily})) for v in (100,250,500,1000,2500,5000) for risk in (.005,.01)])
        summary=report[period]
        summary["subsets"]={}
        for size in range(1,len(configs)+1):
            for subset in combinations(configs,size):
                subset_rows,_=select_events([e for e in events if e["key"] in subset])
                summary["subsets"]["+".join(subset)]=dict(selected=len(subset_rows),five_minute=stats([e["outcomes"]["5"] for e in subset_rows]))
        summary["grouping_controls"]={}
        for mode,rank in (("unrestricted","quality"),("same_batch","quality"),("grouped","identity"),("grouped","quality")):
            rows,reject=select_events(events,mode,rank)
            summary["grouping_controls"][mode+"_"+rank]=dict(selected=len(rows),five_minute=stats([e["outcomes"]["5"] for e in rows]),
                rejected=Counter(r["reason"] for r in reject))
        shipping_universe={"XAUUSD","XAGUSD","EURUSD","GBPUSD","USDJPY","GBPJPY","AUDUSD","USDCAD","EURJPY"}
        roster,_=select_events([e for e in events if e["symbol"] in shipping_universe])
        summary["same_rules_shipping_universe"]=dict(symbols=sorted(shipping_universe),selected=freq(panel.daily,roster),
            five_minute=arm(roster,"5"),additional_selected=len(selected)-len(roster),
            additional_net_r=phases["5"]["net_r"]-stats([e["outcomes"]["5"] for e in roster])["net_r"])
        currencies_used={c for s in SYMBOLS for c in (s[:3],s[3:])}
        summary["without_currency"]={c:stats([e["outcomes"]["5"] for e in selected if c not in (e["symbol"][:3],e["symbol"][3:])]) for c in sorted(currencies_used)}
        summary["without_symbol"]={s:stats([e["outcomes"]["5"] for e in selected if s!=e["symbol"]]) for s in SYMBOLS}
        if period=="transfer":
            hashes={p.name:checksum(p) for p in (HERE/"ticks.py",HERE/"paper.py",HERE/"market.py",HERE/"portfolio.py",HERE/"score.py",HERE/"quotes.py",HERE/"generation.py",HERE/"study.py")}
            inputs=ticks["raw_sources"]
            report[period]["execution_variants"]=[dict(parent=k,improvement_r=z,trial=fingerprint(dict(parent=c,
                policy="first_marketable_quote_in_zone",improvement=z,expiry_minutes=30,code=hashes,inputs=inputs,
                events=checksum(OUT/"events-transfer.json.gz"),manifest=checksum(OUT/"data-manifest.json"))),
                comparisons={a:arm([e for e in events if e["key"]==k],a) for a in phases if a.startswith(f"wait{z}_")})
                for k,c in configs.items() for z in (0,.15)]
    trials=discovery()
    def mechanism(c):
        return {"shifted_fix":"fix_reversal","shifted_auction":"auction_pullback","ny_impulse":"impulse_retest",
                "dollar_pullback":"strength_pullback","late_range_fail":"asia_fail","gold_agreement":"strength_pullback",
                "gold_m15":"native_momentum","gold_h1":"native_momentum","gold_band":"native_band",
                "yen_band":"native_band","gbp_rsi2":"native_rsi2"}.get(c["rule"],c["rule"])
    entry_specs={(t["candidate"]["scope"],t["candidate"]["rule"],t["candidate"]["timeframe"],t["candidate"].get("parent")) for t in trials}
    exit_specs={(c["stop"],c["target"],c["hold"],c.get("exit_policy","full")) for c in (t["candidate"] for t in trials)}
    families={
        "directional trend and impulse": ["trend_cross","pullback","impulse_retest","native_momentum"],
        "price displacement and re-entry":["band_return","native_band","native_rsi2","solo_dislocation"],
        "structural rejection":["swing_reclaim","second_test"],
        "volatility and quote activity":["compression","activity_accept","activity_absorb","liquidity_return"],
        "session range and benchmark inventory":["asia_accept","asia_fail","overnight_pressure","fix_reversal","auction_pullback"],
        "cross-market pressure":["strength_pullback","strength_reversal","metal_residual"],
        "secondary entry after acceptance":["failed_acceptance","patient_retest"],
    }
    actual={mechanism(t["candidate"]) for t in trials}
    assert sorted(actual)==sorted(v for group in families.values() for v in group)
    summary=dict(generations=5,discovery_configs=len(trials),later_execution_configs=8,
            additional_publisher_gate=1,publisher_gate_parent_rules=2,
            labeled_entry_rules=len({t["candidate"]["rule"] for t in trials}),
            mechanism_groups=sorted(actual),families=families,
            entry_variations=len(entry_specs),exit_and_stop_variations=len(exit_specs),
            zero_raw=sum(not t["result"]["funnel"].get("raw",0) for t in trials),
            zero_confirmed=sum(not t["result"]["funnel"].get("confirmed",0) for t in trials),
            zero_completed=sum(not t["result"]["completed"] for t in trials),
            discovery_survivors=len(json.loads((OUT/"shortlist.json").read_text())),
            frozen_comparators=len(configs),portfolio_subsets=2**len(configs)-1,qualified=0,independent=0)
    def pool_results(rows):
        out=dict(selected=freq(sorted(ordered_days),rows),scenarios={})
        for k in ("0","5","15","5_stress","15_stress"):
            done=[e for e in rows if "net_r" in e["outcomes"][k]]
            out["scenarios"][k]=dict(**stats([e["outcomes"][k] for e in rows]),filled=freq(sorted(ordered_days),done))
        return out
    atomic_json(OUT/"qualification.json",dict(discovery=summary,periods=report,
        pooled_ordered_periods={k:pool_results(rows) for k,rows in pooled.items()}))


if __name__=="__main__":
    main()

