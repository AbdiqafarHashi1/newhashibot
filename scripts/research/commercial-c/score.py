"""Channel denominators, frozen portfolio comparisons, clustered uncertainty and subscriber cash scenarios."""
from collections import Counter, defaultdict
import gzip
from itertools import combinations, groupby
import json
import math

import numpy as np
import pandas as pd

from market import PERIODS, Panel, SYMBOLS, asset, minutes
from paper import Replay, stats
from pick import discovery
from portfolio import event_id, legs, select_events
from quotes import CACHE, OUT, atomic_json
from study import compressed, fingerprint, get_entries, simulate


def freq(dates, events):
    counts = Counter(e["day"] for e in events)
    n = np.array([counts[d] for d in dates])
    if not len(n):
        return dict(days=0, total=0)
    return dict(days=len(n), total=int(n.sum()), average=float(n.mean()), median=float(np.median(n)),
                four_plus_pct=float(100*(n>=4).mean()), five_plus_pct=float(100*(n>=5).mean()),
                zeros=int((n==0).sum()), longest_inactive=max((len(list(g)) for k,g in groupby(n==0) if k), default=0))


def grouped(rows, key):
    groups = defaultdict(list)
    for e in rows:
        groups[str(e[key])].append(e)
    return {k:dict(selected=len(v), **stats([e["outcomes"]["5"] for e in v])) for k,v in groups.items()}


def block_uncertainty(dates, rows):
    # Keep every simultaneous asset and signal together in the Nairobi date block.
    matrix = []
    for day in dates:
        done = [e["outcomes"]["5"]["net_r"] for e in rows if e["day"]==day and "net_r" in e["outcomes"]["5"]]
        matrix.append([sum(done),len(done),sum(r>0 for r in done),sum(max(0,r) for r in done),-sum(min(0,r) for r in done)])
    matrix = np.array(matrix)
    out = {}
    for width in (3,5,10):
        rng = np.random.default_rng(602)
        starts = rng.integers(0, len(dates), size=(2000, math.ceil(len(dates)/width)))
        idx = (starts[:,:,None] + np.arange(width)) % len(dates)
        total = matrix[idx.reshape(2000,-1)[:,:len(dates)]].sum(axis=1)
        def interval(a,b):
            v = a[b>0]/b[b>0]
            return np.quantile(v,[.025,.975]).tolist() if len(v) else None
        out[str(width)] = dict(expectancy_r=interval(total[:,0],total[:,1]), win_rate=interval(total[:,2],total[:,1]),
                               profit_factor=interval(total[:,3],total[:,4]))
    return out


def multiple_testing():
    trials = discovery()
    dates = pd.bdate_range("2026-02-09","2026-03-31").strftime("%Y-%m-%d")
    matrix = np.array([[t["result"]["daily_r"].get(d,0.) for d in dates] for t in trials])
    blocks = np.stack([b.sum(axis=1) for b in np.array_split(matrix,np.arange(5,len(dates),5),axis=1)],axis=1)
    scale = np.sqrt((blocks**2).sum(axis=1))
    scaled = np.divide(blocks,scale[:,None],out=np.zeros_like(blocks),where=scale[:,None]>0)
    # Enumerate synchronized 5-day block sign flips; few blocks and sign symmetry are limitations.
    import itertools
    signs = np.array(list(itertools.product([-1,1],repeat=blocks.shape[1])))
    maxima = (scaled @ signs.T).max(axis=0)
    return dict(trials=len(trials), date_blocks=blocks.shape[1], sign_patterns=len(signs),
                familywise_p_for_best=float((maxima>=scaled.sum(axis=1).max()-1e-12).mean()),
                positive_expectancy=sum((r["result"]["expectancy_r"] or 0)>0 for r in trials),
                zero_opportunity=sum(not r["result"]["funnel"].get("confirmed",0) for r in trials),
                zero_completed=sum(not r["result"]["completed"] for r in trials))


def describe(panel, rows, symbols):
    dates = panel.daily
    coverage = panel.coverage
    # Completeness of the common 07:00-17:00 London window, displayed alongside all weekdays.
    complete = [d for d in dates if symbols and all(coverage[s][d] == 120 for s in symbols)]
    miss = [d for d in dates if d not in complete]
    daily = {}
    for d in dates:
        batch = [e for e in rows if e["day"]==d]
        daily[d] = dict(selected=len(batch), completed=sum("net_r" in e["outcomes"]["5"] for e in batch),
                        net_r=sum(e["outcomes"]["5"].get("net_r",0) for e in batch), complete_window=d in complete)
    result = dict(frequency_all_weekdays=freq(dates,rows), frequency_complete=freq(complete,rows),
                  incomplete_dates=miss, incomplete_with_no_selection=[d for d in miss if daily[d]["selected"]==0],
                  outside_weekdays=[e["identity"] for e in rows if e["day"] not in daily],
                  daily=daily, by_symbol=grouped(rows,"symbol"), by_rule=grouped(rows,"key"),
                  by_session=grouped(rows,"session"), by_regime=grouped(rows,"regime"), by_side=grouped(rows,"side"),
                  outcomes={}, uncertainty=block_uncertainty(dates,rows))
    for scenario in ("0","5","15","5_stress","15_stress"):
        outcomes = [e["outcomes"][scenario] for e in rows]
        done = [o for o in outcomes if "net_r" in o]
        def quantiles(k):
            a = [o[k] for o in done if k in o]
            return np.quantile(a,[.1,.5,.9]).tolist() if a else None
        result["outcomes"][scenario] = dict(**stats(outcomes), unresolved=sum(o["state"].startswith("unresolved") for o in outcomes),
            missed=sum("net_r" not in o and not o["state"].startswith("unresolved") for o in outcomes),
            primary_touches=sum(o["state"]=="target" or o.get("tp1",False) for o in done),
            optional_tp2_touches=sum(o.get("tp2",False) for o in done) if any(o.get("tp1") for o in done) else None,
            deviation_r_p10_p50_p90=quantiles("deviation_r"), effective_rr_p10_p50_p90=quantiles("effective_rr"),
            holding_min_p10_p50_p90=quantiles("holding_min"), spread_in_r_p50=float(np.median([
                o["spread"]/e["risk"] for e,o in zip(rows,outcomes) if "net_r" in o])) if done else None,
            target_time_min_p50=float(np.median([o["holding_min"] for o in done if o["state"]=="target"]))
            if any(o["state"]=="target" for o in done) else None,
            net_r_without_best_day=sum(o["net_r"] for o in done) - max((sum(e["outcomes"][scenario].get("net_r",0)
                for e in rows if e["day"]==d) for d in dates),default=0))
    result["leave_one_currency_out"] = {k:stats([e["outcomes"]["5"] for e in rows if k not in (e["symbol"][:3],e["symbol"][3:])])
        for k in sorted({v for e in rows for v,_ in legs(e) if v!="metals"})}
    result["leave_one_instrument_out"] = {s:stats([e["outcomes"]["5"] for e in rows if e["symbol"]!=s]) for s in symbols}
    return result


def capital(rows, initial, risk_pct, months):
    balance, peak, dd, margin, open_risk = float(initial), float(initial), 0., 0., 0.
    positions = []
    rejects = Counter()
    n = overlapping = 0
    def settle(at):
        nonlocal balance, peak, dd, margin, open_risk
        while positions and positions[0][0] < at:
            _, cash, reserve, risk = positions.pop(0)
            balance += cash
            peak = max(peak,balance)
            dd = max(dd,1-balance/peak)
            margin -= reserve
            open_risk -= risk
    # Risk reserve, min/step and 30x leverage are illustrative subscriber constraints only.
    for e in sorted(rows,key=lambda e:(e["at"], e["identity"])):
        at = e["at"]+5
        settle(at)
        o = e["outcomes"]["5"]
        if "net_r" not in o:
            rejects[o["state"]] += 1
            continue
        s = e["symbol"]
        contract = 100 if s=="XAUUSD" else 5000 if s=="XAGUSD" else 100000
        unit_risk = abs(o["entry"]-o["stop"])*contract/o["quote_per_usd_entry"]
        unit_margin = o["entry"]*contract/o["quote_per_usd_entry"]/30
        cap = max(0,min(balance*risk_pct, balance*.02-open_risk))/unit_risk
        lots = math.floor(100*min(cap,max(0,balance-margin)/unit_margin)+1e-10)/100
        if lots < .01:
            rejects["lot_margin_or_open_risk"] += 1
            continue
        # Trading P&L in quote currency. Conversion rates are adverse historical bid/ask references.
        cash = o["net_r"]*e["risk"]*contract*lots/o["quote_per_usd_exit"]
        used, risk = lots*unit_margin, lots*unit_risk
        overlapping += bool(positions)
        margin += used
        open_risk += risk
        positions.append((o["exit_at"],cash,used,risk))
        positions.sort()
        n += 1
    settle(float("inf"))
    return dict(initial=initial, risk_pct=risk_pct, trades=n, entries_while_open=overlapping, reasons=dict(rejects),
                trading_cash=balance-initial, subscription=29*months, after_subscription=balance-initial-29*months,
                closed_cash_drawdown_pct=100*dd, unresolved_fills=sum(v for k,v in rejects.items() if k.startswith("unresolved")))


def score_period(period):
    replay = Replay(Panel(period))
    panel = replay.panel
    configs = json.loads((OUT/"frozen.json").read_text())
    events, funnels = [], {}
    for c in configs:
        name = fingerprint(c)[:12]
        proposals, funnel = get_entries(replay,c)
        funnels[name] = funnel
        for e in proposals:
            outcomes = {}
            for delay, stress in ((0,False),(5,False),(15,False),(5,True),(15,True)):
                outcomes[str(delay)+("_stress" if stress else "")] = simulate(replay,e,c,delay,stress,True)
            events.append(dict(e, key=name, identity=event_id(c,e), outcomes=outcomes))
    selected, reject = select_events(events)
    all_symbols = sorted({s for c in configs for s in SYMBOLS if asset(s)==c["scope"]})
    report = dict(period=period, instruments=all_symbols, coverage_by_symbol=panel.coverage, funnel_before_grouping=funnels,
                  grouping_rejections=Counter(r["reason"] for r in reject), combined=describe(panel,selected,all_symbols),
                  subsets={}, grouped_variants={}, assets={}, contribution={}, individuals={})
    for c in configs:
        k = fingerprint(c)[:12]
        standalone, _ = select_events([e for e in events if e["key"]==k])
        report["individuals"][k] = describe(panel,standalone,[s for s in SYMBOLS if asset(s)==c["scope"]])
    for n in range(1,len(configs)+1):
        for subset in combinations([fingerprint(c)[:12] for c in configs],n):
            rows, _ = select_events([e for e in events if e["key"] in subset])
            report["subsets"]["+".join(subset)] = dict(**stats([e["outcomes"]["5"] for e in rows]), frequency=freq(panel.daily,rows))
    for mode, rank in (("unrestricted","quality"),("same_batch","quality"),("grouped","identity")):
        rows, _ = select_events(events,mode,rank)
        report["grouped_variants"][mode+"_"+rank] = dict(**stats([e["outcomes"]["5"] for e in rows]),frequency=freq(panel.daily,rows))
    for scope in ("fx","gold","silver"):
        rows, _ = select_events([e for e in events if asset(e["symbol"])==scope])
        report["assets"][scope] = dict(**stats([e["outcomes"]["5"] for e in rows]),frequency=freq(panel.daily,rows))
    for c in configs:
        k = fingerprint(c)[:12]
        rows, _ = select_events([e for e in events if e["key"]!=k])
        report["contribution"][k] = dict(incremental_count=len(selected)-len(rows),incremental_net_r=
            report["combined"]["outcomes"]["5"]["net_r"]-sum(e["outcomes"]["5"].get("net_r",0) for e in rows))
    report["capital_scenarios"] = [capital(selected,v,risk,len(set(d[:7] for d in panel.daily)))
        for v in (100,250,500,1000,2500,5000) for risk in (.005,.01)]
    compressed(OUT/f"score-{period}.json.gz",report)
    compressed(OUT/f"events-{period}.json.gz",dict(events=events,selected=[e["identity"] for e in selected],rejected=reject))
    print(period, report["combined"]["frequency_all_weekdays"],report["combined"]["outcomes"]["5"]["net_r"])


if __name__ == "__main__":
    for period in PERIODS:
        score_period(period)
    atomic_json(OUT/"multiplicity.json",multiple_testing())

