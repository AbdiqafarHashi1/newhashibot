"""Render the review tables from the committed mission qualification receipt."""
import gzip
import json
from quotes import OUT

PERIODS = {"discovery":"Feb–Mar development","selection":"September selection","review":"October review",
           "transfer":"Apr–May transfer","july":"July additional transfer"}
RULES = {"cdc9c35a87f8":"Gold 15m dislocation","6ffd1e7c4af5":"Gold 5m pullback",
         "11f6f16a5602":"FX 60m pullback","6518606e0b9a":"Gold 5m band"}
def fmt(x,dec=2):
    return "—" if x is None else f"{x:.{dec}f}"
def pct(x):
    return "—" if x is None else f"{100*x:.1f}%"
def table(lines, headers, rows):
    lines.extend(["","| "+" | ".join(headers)+" |","|"+"|".join("---" for _ in headers)+"|"])
    for row in rows:
        lines.append("| "+" | ".join(map(str,row))+" |")
    lines.append("")
def outcomes(name,o):
    return [name,o["completed"],f"{o['wins']}/{o['losses']}/{o['breakeven']}",pct(o["win_rate"]),
            fmt(o["mean_win_r"]),fmt(o["mean_loss_r"]),fmt(o["profit_factor"]),fmt(o["expectancy_r"],3),fmt(o["net_r"])]
OUTCOMES=["Arm","Fills","Win/loss/flat","Net win rate","Avg win R","Avg loss R","PF","R/fill","Total R"]


def main():
    receipt=json.loads((OUT/"qualification.json").read_text())
    data=receipt["periods"]
    lines=["# Channel qualification scorecard","",
        "Each row uses newly selected identities assigned to the Nairobi date of confirmation. A fill requires executable entry and a resolved exit in these portfolio samples. Historical reference delay starts at confirmation. The clock for real Telegram receipt remains unobserved. All weekdays in the declared scoring interval count, including losses, partial coverage, and holidays with quotes. The active core window has 120 five-minute buckets from 07:00 through 17:00 London time. The selected scope has 12 FX pairs and Gold.","",
        "## Frequency"]
    rows=[]
    for p,label in PERIODS.items():
        v=data[p]
        for k,f in (("selected",v["selected_frequency"]),("5m filled",v["scenarios"]["5"]["fill_frequency"]),
                    ("15m filled",v["scenarios"]["15"]["fill_frequency"])):
            rows.append([label,k,f["days"],len(v["incomplete_core_days"]),f["total"],fmt(f["average"]),fmt(f["median"],0),fmt(f["four_plus_pct"],1)+"%",fmt(f["five_plus_pct"],1)+"%",f["zeros"],f["longest_inactive"]])
    table(lines,["Period","Stage","Weekdays","Partial","Events","Avg/day","Median/day","≥4 days","≥5 days","Zero days","Max zero streak"],rows)
    lines.append("March 30 and 31 had incomplete core-window coverage on at least one eligible instrument. Among the 35 complete development days, there were 147 five-minute fills and zero inactive days. The tables retain all 37 dates. The only development zero-fill date occurred on a partial day. The full date and instrument counts are in qualification.json.")
    lines.extend(["","## Outcomes after costs"])
    for p,label in PERIODS.items():
        v=data[p]
        lines.extend(["","### "+label+"","","Execution uses "+v["execution"]+"."])
        table(lines,OUTCOMES,[outcomes(name,v["scenarios"][k]) for k,name in (("0","Immediate"),("5","5m"),("15","15m"),("5_stress","5m stress"),("15_stress","15m stress"))])
        s=v["scenarios"]["5"]
        f=s["fill_frequency"]
        b=v["five_minute_block_95pct"]["5"]
        lines.append(f"Five-minute arrival missed {fmt(s['missed_pct'],1)}% of selections. Primary target reached on {s['primary_target_touches']}/{s['completed']} fills ({pct(s['primary_touch_rate'])}). The comparator exits the entire position at its primary target, stop or time limit. The secondary-target field is empty. Unresolved outcomes {s['unresolved']}.")
        lines.append("")
        lines.append(f"The five-day-block 95% interval for net wins is {pct(b['win_rate'][0])}–{pct(b['win_rate'][1])}, for expectancy {fmt(b['expectancy_r'][0],3)} to {fmt(b['expectancy_r'][1],3)}R, and for PF {fmt(b['profit_factor'][0])}–{fmt(b['profit_factor'][1])}. Removing the best day leaves {fmt(v['without_best_day'])}R. The receipt also reports three- and ten-day blocks.")
    lines.extend(["","## Frozen strategies and incremental contribution","",
        "Standalone applies the same exposure grouping within that strategy. Incremental counts and R compare the full portfolio to a replay excluding that strategy, with all competing opportunities ranked again. Individual increments can overlap."])
    for p in ("review","transfer","july"):
        r=data[p]
        lines.extend(["","### "+PERIODS[p]])
        rows=[]
        for k,label in RULES.items():
            x=r["individual"][k];o=x["standalone"];a=r["raw_watches_confirmed"][k]
            rows.append([label,a["watches"],a["confirmed"],x["standalone_selected"]["total"],o["completed"],fmt(o["fill_frequency"]["average"]),pct(o["win_rate"]),fmt(o["profit_factor"]),fmt(o["expectancy_r"],3),fmt(o["net_r"]),x["incremental_grouped_count"],fmt(x["incremental_r"])])
        table(lines,["Strategy","Watches","Confirms","Selected alone","5m fills","Fills/day","Net wins","PF","R/fill","Net R","Added selections","Added R"],rows)
        table(lines,OUTCOMES,[outcomes(label,r["by_asset"][key]) for key,label in (("fx","FX only"),("gold","Gold only"),("silver","Silver only"))]+[outcomes("Combined",r["scenarios"]["5"])])
        rows=[]
        for k,label in RULES.items():
            x=r["individual"][k]
            for scenario in ("0","15","5_stress","15_stress"):
                o=x["standalone_delay"][scenario]
                rows.append([label,scenario,o["completed"],pct(o["win_rate"]),fmt(o["profit_factor"]),fmt(o["net_r"])])
        table(lines,["Strategy alone","Delay in minutes","Fills","Net wins","PF","Net R"],rows)
    lines.extend(["","## Execution and opportunity quality","",
        "A completed winner has positive realized R after the spread, adverse slippage, commission and applicable financing reserve. The zero-minute arm is a latency lower bound. Median entry deviation uses initial risk, with positive values representing a worse fill. PT and stop timing use the arrival clock. A target-ladder touch can occur after the policy's earlier exit and never substitutes for realized profit."])
    rows=[]
    for p,label in PERIODS.items():
        o=data[p]["scenarios"]["5"]; m=o["p10_p50_p90"]
        rows.append([label,fmt(m["deviation_r"][1],3),fmt(m["effective_rr"][1]),fmt(m["holding_min"][1],0),fmt(o["target_holding_minutes"][1],0),
            fmt(o["stop_holding_minutes"][1],0),fmt(m["mfe_r_bound"][1]),fmt(m["mae_r_bound"][1]),fmt(m["to_mfe_min"][1],0),fmt(m["giveback_r_bound"][1]),fmt(o["spread_in_r"][1],3),o["financing_charged_fills"]])
    table(lines,["Period, 5m","Entry dev R","Effective RR","Hold min","Target min","Stop min","MFE R","MAE R","Min to MFE","Giveback R","Spread R","Financed"],rows)
    levels=["0.5","0.75","1.0","1.25","1.5","2.0","3.0"]
    table(lines,["Hits before original stop","Fills"]+[v+"R" for v in levels],[[label,data[p]["scenarios"]["5"]["completed"]]+[data[p]["scenarios"]["5"]["ordered_hits_before_original_stop"][level] for level in levels] for p,label in PERIODS.items()])
    lines.append("Actual long entries cross ASK and mark exits at BID. Shorts cross BID and mark exits at ASK. A stop can gap through its level. Base and stress reserve $3.50/$5 per lot per side plus 0.5/1.5 bps of adverse slippage per side, or $0.02/$0.05 per ounce on Gold. A crossed 17:00 New York financing boundary reserves 1/2 bps with a triple Wednesday charge. No frozen five-minute position crossed it. Dated account-specific financing remains unverified.")
    lines.extend(["","### Patient-entry transfer"])
    rows=[]
    for prefix,label in (("","Original"),("wait0_","Wait for reference"),("wait0.15_","Wait for 0.15R improvement")):
        for key in ("5","15","5_stress","15_stress"):
            o=data["transfer"]["scenarios"][prefix+key]
            rows.append([label,key,o["completed"],fmt(o["fill_frequency"]["average"]),pct(o["win_rate"]),fmt(o["profit_factor"]),fmt(o["net_r"])])
    table(lines,["Entry policy","Minutes","Fills","Fills/day","Net wins","PF","Net R"],rows)
    lines.extend(["","### Second Gold quote publisher, July","",
        "The preregistered sensitivity kept entries and fills on Exness. Only the two reversal signals consulted HistData for a directional two-minute quote move. Of 96 relevant confirmations, 31 passed, 57 lacked sufficient directional movement and eight had stale or absent prices. The underlying HistData liquidity provider is unspecified."])
    with gzip.open(OUT/"july-publisher.json.gz") as z:
        july=json.load(z)
    table(lines,OUTCOMES,[outcomes(label+" "+k,arm["scenarios"][k]) for label,arm in july["arms"].items() for k in ("0","5","15","5_stress","15_stress")])
    for p in ("review","transfer","july"):
        r=data[p]
        lines.extend(["","## "+PERIODS[p]+" exposures","","Session labels use local London and New York clocks. The Asia/other bucket includes early London observations outside the narrow London and overlap labels. Regime uses the closed 8-bar minus 24-bar average divided by ATR."])
        rows=[]
        for dimension in ("by_session","by_regime","by_side"):
            for k,x in r[dimension].items():
                s=x["five_minute"]
                rows.append([dimension[3:],{"1":"Long","-1":"Short"}.get(k,k),x["selected"],s["completed"],pct(s["win_rate"]),fmt(s["net_r"])])
        table(lines,["Dimension","Value","Selected","5m fills","Net wins","Net R"],rows)
        rows=[]
        for k,v in sorted(r["by_symbol"].items()):
            o=r["by_instrument"].get(k,{}).get("five_minute",{})
            rows.append([k,v["selected"],fmt(v["selected"]/r["all_eligible_weekdays"]),o.get("completed",0),fmt(o.get("net_r",0)),fmt(v["median_spread_bps"],3),
                fmt(v["p95_spread_bps"],3),fmt(v["median_atr_bps"],2),fmt(v["median_ticks_per_15m"],0),len(v["incomplete_days"])])
        table(lines,["Instrument","Selected","Per day","5m fills","Net R","Median spread bps","P95 spread bps","Median ATR bps","Updates/15m","Partial days"],rows)
        lines.append(f"Synchronized observed 15-minute Gold/Silver close returns correlated {fmt(r['gold_silver_return_correlation'],3)} across {r['synchronized_m15_return_pairs']:,} pairs. Zero Silver selections followed a failed September gate. Signed currency counts, each leave-one-instrument and leave-one-currency result, and all fifteen portfolio comparisons are in qualification.json.")
        lines.extend(["","### Losing and inactive days","","Negative days at five-minute arrival, shown in Nairobi dates and R."])
        losing=[f"{d['day']} ({d['net_r']:+.2f}R)" for d in r["chronological_days"] if d["net_r"]<0]
        lines.extend(["",", ".join(losing)+".","","Zero-fill days "+str(sum(d["fills"]==0 for d in r["chronological_days"]))+". The chronological_days ledger retains every date, including every positive, flat and partial date."])
    lines.extend(["","## Subscriber capital","",
        "Illustrative standard USD account, $29 per observed calendar month, 30× leverage, 0.01 minimum and lot step. One lot represents 100,000 base FX units, 100 oz Gold or 5,000 oz Silver. The simulator floors to the affordable lot, reserves margin and caps concurrent initial risk at 2%. Per-entry risk is 0.5% or 1% of settled cash. Account constraints enter this table only. Drawdown is measured on settled cash and omits intratrade marks. Fees are deducted from the interval result. An authenticated historical contract for a cent account was unavailable."])
    for p in ("review","transfer","july"):
        lines.extend(["","### "+PERIODS[p]])
        rows=[]
        for a in data[p]["account_ladder"]:
            rows.append([a["initial"],pct(a["risk_pct"]),a["trades"],a["reasons"].get("lot_margin_or_open_risk",0),a["entries_while_open"],fmt(a["trading_cash"]),a["subscription"],fmt(a["after_subscription"]),fmt(a["closed_cash_drawdown_pct"])+"%"])
        table(lines,["Initial USD","Risk","Trades","Lot/margin/risk skips","Overlapping entries","Trading USD","Fee USD","After fee USD","Cash DD"],rows)
    lines.extend(["","## Three ordered-quote review periods","",
        "These descriptive totals count the 79 trading weekdays that were scored after freezing the original portfolio. Position R is comparable across executable simulations. The periods are development data and the capital balances are separate scenarios."])
    rows=[]
    for scope,v in receipt["pooled_ordered_periods"].items():
        for k in ("5","15","5_stress","15_stress"):
            o=v["scenarios"][k]
            rows.append([scope,k,v["selected"]["total"],o["completed"],fmt(o["filled"]["average"]),pct(o["win_rate"]),fmt(o["profit_factor"]),fmt(o["expectancy_r"],3),fmt(o["net_r"])])
    table(lines,["Portfolio","Minutes","Selected","Fills","Fills/day","Net wins","PF","R/fill","Net R"],rows)
    lines.append("All period, regime, delay, individual, capital, daily and source data remain available in the [qualification receipt](qualification.json).")
    (OUT/"SCORECARD.md").write_text("\n".join(lines)+"\n")


if __name__=="__main__":
    main()

